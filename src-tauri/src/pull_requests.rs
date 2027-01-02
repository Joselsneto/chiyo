//! Open PRs, through the `gh` already signed in on the computer.

use crate::shell;

/// Must match `RawPullRequest` in `src/domain/github.ts`.
const FIELDS: &str = "number,title,url,isDraft,mergeable,updatedAt,labels,statusCheckRollup";

pub fn read(path: &str) -> Result<String, String> {
    let output = shell::run(
        "gh",
        &[
            "pr", "list", "--state", "open", "--limit", "50", "--json", FIELDS,
        ],
        path,
    )?;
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
        format!("GitHub: {}", stderr.lines().next().unwrap_or("error"))
    }
}
