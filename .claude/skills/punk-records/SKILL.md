---
name: punk-records
description: Saves what was learned in the session to punk-records/ and cleans up old notes. Use before opening a PR, when the person corrects you, when something took time to figure out, or when asked to "remember this".
---

# Punk Records

The project's memory, shared by every agent. A bad note gets in the way of all of them,
so the default is not to write.

1. List the notes in `punk-records/` and read the ones that touch the subject.
2. Look through the conversation for: corrections you received, assumptions that proved false,
   tool quirks, decisions and the reasons behind them.
3. For each one, pick the first destination that fits:
   - can a test, type, lint or hook enforce it? Create that and write no note;
   - is it work left for later? Open an issue;
   - would an agent on another task get it wrong without knowing this? Write the note;
   - otherwise, drop it.
4. Prefer fixing an existing note. New note: one subject per file, a `# Title` that says what
   it is about, short bullets, 40 lines at most.
5. Delete or fix whatever this session showed is no longer true.

The repository is public: no secrets, personal data or names of private projects.
Changes to the notes go in the same PR as the work that prompted them.

When done, say in one line per item what was written, fixed or deleted.
