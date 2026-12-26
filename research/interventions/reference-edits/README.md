# Transfer a value by reference

A [study of bar-code verification](https://doi.org/10.1056/NEJMsa0907115) investigated transcription mistakes during medication administration. The transferable idea is to let a person select an item and have a system carry its identity across the handoff. A coding agent often has the right value in view and still has to reproduce every character in a tool call.

The [editor](editor.mjs) assigns field numbers to a snapshot of JSON documents. Both tools can write a string to a numbered field. The experimental tool also accepts a source number, so `[[4,7]]` writes the original contents of field 7 into field 4. The agent still has to pick both fields correctly. Misreading a number can transfer a perfectly spelled value to the wrong place.

The [pilot](trials/manifest-copy/plan.json) measures complete configuration patches. The grader receives the final documents without tool metadata. Costs include failures. The registry assesses accuracy gains. The plan also tests a separate efficiency hypothesis because even a perfect control can be expensive. A lower bill alone cannot advance a runtime profile.

This prototype receives flat, already visible string fields. It cannot fetch files, execute replies or access another snapshot. An interactive editor would also need to reject stale snapshots and respect read and write permissions.
