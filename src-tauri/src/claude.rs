//! Hands a prompt to Claude Code's own command line, which runs the agent.
//! Chiyo itself never writes to the project or to the session.

use crate::shell;

/// The agent runs in the background, so it outlives Chiyo.
pub fn start(project: &str, prompt: &str) -> Result<(), String> {
    let output = shell::run_as_person("claude", &arguments(prompt), project).map_err(|error| {
        if error.ends_with(shell::TOO_SLOW) {
            // It may have started anyway, and sending again could start two agents.
            format!("{error}. Check the board before sending again.")
        } else {
            error
        }
    })?;
    if output.ok {
        Ok(())
    } else {
        Err(output.stderr.trim().to_string())
    }
}

/// Anything after `--` is text, even when it looks like an option.
fn arguments(prompt: &str) -> [&str; 3] {
    ["--bg", "--", prompt]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_prompt_arrives_untouched() {
        for prompt in [
            "--dangerously-skip-permissions",
            "it's \"quoted\" and\nhas two lines",
            "$(touch /tmp/pwned) `id` ; rm -rf x && echo $HOME",
        ] {
            let mut command = vec!["%s|"];
            command.extend(arguments(prompt));
            let output = shell::run_as_person("printf", &command, "/").unwrap();
            assert_eq!(output.stdout, format!("--bg|--|{prompt}|"));
        }
    }
}
