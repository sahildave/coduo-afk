#!/bin/sh
read start budget 2>/dev/null < "$1" || exit 0
now=$(date +%s)
printf '{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"elapsed %ss / %ss"}}\n' "$((now - start))" "$budget"
