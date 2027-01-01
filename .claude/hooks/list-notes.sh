#!/bin/sh
# Shows the agent, at the start of the session, which notes exist.
# The list is built from the files on the spot. A saved index would conflict between parallel PRs.
cd "${CLAUDE_PROJECT_DIR:-.}/punk-records" 2>/dev/null || exit 0

echo "Notes in punk-records/. Read the ones on a subject before touching it:"
for file in *.md; do
  [ -f "$file" ] || continue
  title=$(sed -n 's/^# //p' "$file" | head -n 1)
  echo "- punk-records/$file: $title"
done
