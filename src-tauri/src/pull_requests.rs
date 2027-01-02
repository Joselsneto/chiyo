//! Reads the open PRs and what one changes, and merges one, through the `gh` already signed in on the computer.

use crate::shell;

/// Must match `RawPullRequest` in `src/domain/github.ts`.
const FIELDS: &str = "number,title,url,isDraft,mergeable,updatedAt,baseRefOid,headRefOid,\
    additions,deletions,changedFiles,labels,statusCheckRollup";
/// Must match `RawFile` in `src/domain/changes.ts`. The rest, such as the commits, would only make
/// the answer larger.
const FILE_FIELDS: &str =
    "[.files[] | {filename, previous_filename, status, additions, deletions, patch}]";

pub fn read(path: &str) -> Result<String, String> {
    gh(
        path,
        &[
            "pr", "list", "--state", "open", "--limit", "50", "--json", FIELDS,
        ],
    )
}

/// Not `gh pr diff`, which takes no commit and could show one that is not on the screen.
/// GitHub stops at 300 files without saying so.
pub fn changes(path: &str, base: &str, commit: &str) -> Result<String, String> {
    gh(
        path,
        &["api", &comparison(base, commit), "--jq", FILE_FIELDS],
    )
}

/// `gh` fills in the owner and the repository.
fn comparison(base: &str, commit: &str) -> String {
    format!("repos/{{owner}}/{{repo}}/compare/{base}...{commit}")
}

/// Merges on GitHub only: the branches and files on this computer stay as they are. It never uses
/// `--admin`, so GitHub still refuses what the repository's rules do not allow.
pub fn merge(path: &str, number: u32, commit: &str) -> Result<(), String> {
    // `gh` wants to be told how. This is what the button on GitHub would do for this person.
    let field = "viewerDefaultMergeMethod";
    let method = gh(
        path,
        &[
            "repo",
            "view",
            "--json",
            field,
            "--jq",
            &format!(".{field}"),
        ],
    )?;
    let method = format!("--{}", method.trim().to_lowercase());
    let number = number.to_string();
    gh(
        path,
        &[
            "pr",
            "merge",
            &number,
            &method,
            "--match-head-commit",
            commit,
        ],
    )?;
    Ok(())
}

fn gh(path: &str, args: &[&str]) -> Result<String, String> {
    let output = shell::run("gh", args, path)?;
    if output.ok {
        Ok(output.stdout)
    } else {
        Err(explain(&output.stderr))
    }
}

fn explain(stderr: &str) -> String {
    let text = stderr.to_lowercase();
    if text.contains("gh auth login") || text.contains("authentication") {
        "Sign in to GitHub from the terminal: gh auth login".into()
    } else if text.contains("no git remotes")
        || text.contains("none of the git remotes")
        || text.contains("not a git repository")
    {
        "No GitHub repository".into()
    } else {
        let reason = stderr.lines().next().unwrap_or("error");
        // `gh` starts some of them with its mark for a failure, or with its own name.
        let reason = reason.trim_start_matches("X ").trim_start_matches("gh: ");
        format!("GitHub: {reason}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_why_a_merge_was_refused() {
        let stderr = "X Pull request a/b#7 is not mergeable: the base branch policy prohibits the merge.\nTo use administrator privileges, add the `--admin` flag.\n";
        assert_eq!(
            explain(stderr),
            "GitHub: Pull request a/b#7 is not mergeable: the base branch policy prohibits the merge."
        );
    }

    #[test]
    fn compares_from_the_base_to_the_commit() {
        assert_eq!(
            comparison("523469f", "0514bb7"),
            "repos/{owner}/{repo}/compare/523469f...0514bb7"
        );
    }

    #[test]
    fn says_why_the_changes_did_not_come() {
        assert_eq!(
            explain("gh: Not Found (HTTP 404)\n"),
            "GitHub: Not Found (HTTP 404)"
        );
    }
}
