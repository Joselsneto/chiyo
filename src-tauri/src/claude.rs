//! Hands a prompt to Claude Code's own command line, which runs the agent.
//! Chiyo itself never writes to the project or to the session.

use crate::shell;
use std::path::Path;

/// The agent runs in the background, so it outlives Chiyo.
/// Returns what Claude Code printed, which says which session it is.
pub fn start(
    project: &str,
    prompt: &str,
    model: Option<&str>,
    effort: Option<&str>,
) -> Result<String, String> {
    let args = start_args(prompt, model, effort);
    send(
        project,
        &args.iter().map(String::as_str).collect::<Vec<_>>(),
    )
}

/// `--model=x`, in one piece, so that a value can never become an option of its own.
fn start_args(prompt: &str, model: Option<&str>, effort: Option<&str>) -> Vec<String> {
    let mut args = vec!["--bg".to_string()];
    args.extend(model.map(|model| format!("--model={model}")));
    args.extend(effort.map(|effort| format!("--effort={effort}")));
    args.extend(["--".to_string(), prompt.to_string()]);
    args
}

/// Returns what Claude Code printed, which says which session got the prompt.
/// Any other option would make it answer in a copy of the session.
pub fn resume(cwd: &str, id: &str, prompt: &str) -> Result<String, String> {
    send(cwd, &["--bg", "--resume", id, "--", prompt])
}

/// Ends the process of a session. The conversation stays, ready to be continued.
pub fn stop(home: &Path, id: &str) -> Result<(), String> {
    let output = shell::run("claude", &["stop", id], &home.to_string_lossy())?;
    answer(output).map(|_| ())
}

/// What is left of the person's plan, in Claude Code's own JSON. It asks Anthropic for it, without a
/// prompt, so it spends nothing. Neither a session nor the person's hooks and MCP servers are started.
pub fn read_limits(home: &Path) -> Result<String, String> {
    let args = [
        "-p",
        "--input-format=stream-json",
        "--output-format=stream-json",
        "--verbose",
        "--no-session-persistence",
        "--strict-mcp-config",
        r#"--settings={"disableAllHooks":true}"#,
    ];
    let question = r#"{"type":"control_request","request_id":"limits","request":{"subtype":"get_usage","skip_behaviors":true}}"#;
    answer(shell::run_with_input(
        "claude",
        &args,
        &format!("{question}\n"),
        &home.to_string_lossy(),
    )?)
}

/// The prompt comes after `--`, so it is text even when it looks like an option.
fn send(cwd: &str, args: &[&str]) -> Result<String, String> {
    let output = shell::run_as_person("claude", args, cwd).map_err(|error| {
        if error.ends_with(shell::TOO_SLOW) {
            // It may have started anyway, and sending again could start two agents.
            format!("{error}. Check the board before sending again.")
        } else {
            error
        }
    })?;
    answer(output)
}

fn answer(output: shell::Output) -> Result<String, String> {
    if output.ok {
        Ok(output.stdout)
    } else {
        Err(output.stderr.trim().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_was_chosen_is_passed() {
        let args = |model, effort| start_args("--version", model, effort);
        assert_eq!(args(None, None), ["--bg", "--", "--version"]);
        assert_eq!(
            args(Some("sonnet"), None),
            ["--bg", "--model=sonnet", "--", "--version"]
        );
        assert_eq!(
            args(None, Some("low")),
            ["--bg", "--effort=low", "--", "--version"]
        );
        assert_eq!(
            args(Some("sonnet"), Some("low")),
            ["--bg", "--model=sonnet", "--effort=low", "--", "--version"]
        );
    }

    #[test]
    fn the_prompt_arrives_untouched() {
        for prompt in [
            "--dangerously-skip-permissions",
            "it's \"quoted\" and\nhas two lines",
            "$(touch /tmp/pwned) `id` ; rm -rf x && echo $HOME",
        ] {
            let args = ["%s|", "--bg", "--", prompt];
            let output = shell::run_as_person("printf", &args, "/").unwrap();
            assert_eq!(output.stdout, format!("--bg|--|{prompt}|"));
        }
    }
}
