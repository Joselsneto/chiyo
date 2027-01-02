# How many tokens a Claude Code session spent

Checked in 269 real sessions and the 230 files of their subagents, on versions up to 2.1.358.

- Each `assistant` line has `message.usage`. **One message takes several lines**, one per block, and all
  repeat its `message.id` and its usage. Count each id once.
- `cache_read_input_tokens` is apart from the other counts, and was 36 times all of them together. The
  rest is almost all `cache_creation_input_tokens` and `output_tokens`. `input_tokens` is close to zero.
- **Without a `stop_reason` in any line of a message, its count is not final**, and is far too small.
  Subagent files of some versions before 2.1.309 never got the final one.
- Subagents are only counted in their own files, in `<session>/subagents/`. `toolUseResult.usage`, in the
  main one, repeats part of it.
- **The summary of a long conversation is a call too**, and is in neither. Since about 2.1.345 it is in
  `<session>/subagents/model-calls/calls.jsonl.record`: `attachment.sent`, and then `attachment.came`
  with the `requestId` and the usage. Before, the only sign of it is a `compact_boundary` line.
- All the lines of these files, 300,000 of them, were complete. One that is not JSON was cut.
- A session can have all of this far from its end, so the last lines of the file never give a total.
  Picking a few fields from all the lines in Rust took 0.2 s for the largest one (368 MB) and 2 ms for
  the median. Delivering the lines themselves would freeze the screen: see `tauri.md`.
