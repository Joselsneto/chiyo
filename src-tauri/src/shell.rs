//! Runs `git`, `gh` and `claude` with a time limit.

use std::{
    io::{ErrorKind, Read},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const TIMEOUT: Duration = Duration::from_secs(20);
/// Ends the message of a program stopped by the time limit.
pub const TOO_SLOW: &str = "took too long to respond";
const SHELL_TIMEOUT: Duration = Duration::from_secs(5);

pub struct Output {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

pub fn run(program: &str, args: &[&str], cwd: &str) -> Result<Output, String> {
    run_within(TIMEOUT, program, args, cwd)
}

pub fn run_within(
    timeout: Duration,
    program: &str,
    args: &[&str],
    cwd: &str,
) -> Result<Output, String> {
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .env("PATH", full_path())
        .env("GH_PROMPT_DISABLED", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
    wait(command, program, timeout)
}

/// Runs a program as if the person had typed it in their terminal. What it starts keeps running
/// with this environment, so it gets none of the limits above, and it needs the real PATH:
/// without it, an agent would not find tools like `node`.
pub fn run_as_person(program: &str, args: &[&str], cwd: &str) -> Result<Output, String> {
    let path = terminal_path().map_or_else(full_path, |path| format!("{path}:{}", full_path()));
    let mut command = Command::new(program);
    command.args(args).current_dir(cwd).env("PATH", path);
    wait(command, program, TIMEOUT)
}

/// Asks the person's shell, because it is the one that reads files like `.zshrc`.
fn terminal_path() -> Option<String> {
    let shell = std::env::var("SHELL").ok()?;
    // `+m`: otherwise it takes over the terminal Chiyo runs in, and Ctrl-C stops working there.
    let args = ["+m", "-ilc", "/usr/bin/env"];
    let output = run_within(SHELL_TIMEOUT, &shell, &args, "/").ok()?;
    // The startup files can print anything before it.
    let path = output.stdout.lines().rev();
    path.filter_map(|line| line.strip_prefix("PATH="))
        .next()
        .map(str::to_string)
}

fn wait(mut command: Command, program: &str, timeout: Duration) -> Result<Output, String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| match e.kind() {
            ErrorKind::ArgumentListTooLong => {
                format!("The text is too long to hand to {program}. Nothing was sent.")
            }
            _ => format!("Could not run {program}: {e}"),
        })?;

    // Read in parallel: a large output would fill the pipe and hang the process.
    let stdout = drain(child.stdout.take());
    let stderr = drain(child.stderr.take());
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if started.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{program} {TOO_SLOW}"));
        }
        thread::sleep(Duration::from_millis(20));
    };
    Ok(Output {
        ok: status.success(),
        stdout: stdout.join().unwrap_or_default(),
        stderr: stderr.join().unwrap_or_default(),
    })
}

fn drain(pipe: Option<impl Read + Send + 'static>) -> thread::JoinHandle<String> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        String::from_utf8_lossy(&bytes).into_owned()
    })
}

/// An app opened from Finder does not inherit the terminal's PATH, so a `gh` installed by
/// Homebrew, or a `claude` installed by its own installer, would not be found.
fn full_path() -> String {
    let current = std::env::var("PATH").unwrap_or_default();
    let home = std::env::var("HOME").unwrap_or_default();
    format!("{current}:{home}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_when_a_text_is_too_long() {
        let text = "x".repeat(4 * 1024 * 1024);
        let error = run("printf", &["%s", &text], "/").err().unwrap();
        assert!(error.starts_with("The text is too long"), "{error}");
    }

    #[test]
    fn gives_up_on_a_slow_program() {
        let started = Instant::now();
        assert!(run_within(Duration::from_millis(100), "sleep", &["5"], "/").is_err());
        assert!(started.elapsed() < Duration::from_secs(2));
    }
}
