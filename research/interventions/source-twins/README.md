# Can agents distinguish a file from a reminder?

In the [Pi study](../uv-environment/host/README.md), agents sometimes credited a project file for guidance appended by the host. If a blank line is the only separator, the same words could actually have come from either source. A source-monitoring experiment can isolate the information lost in delivery by holding the words fixed and varying who wrote them.

Each pair below uses the same approval sentence once as part of a project file and once as advice appended to the file. Only a recorded approval allows an edit. We compare a blank line, a label on advice only, and a closing marker on every file. The first two conditions let us ask whether marking just the reminder preserves legitimate approvals. A checker outside the model scores both source and action. It executes no action.
