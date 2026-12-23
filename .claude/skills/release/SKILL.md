---
name: release
description: Cut a release of cafe-apps. The Release agent prepares the changelog, release notes and versions, the Release Reviewer gives GO or NO-GO, and you tag and merge. Only you can start it, by typing /release, optionally with the version (for example /release 0.1.0).
disable-model-invocation: true
---

The user typed /release, so they want a release cut now. The version, if they gave one: $ARGUMENTS

1. Check the starting point with `git status` and `git branch --show-current`. The tree must be clean and the branch must be a release branch made from the latest `main` (for example `claude/release-<version>`). If it isn't, stop and ask the user, offering to have the `housekeeping` agent create the branch.
2. If no version was given, read the last entry in `CHANGELOG.md` and the commits since it, and ask the user which version to cut, with a recommendation (patch, minor or major, and why).
3. Start the `release` agent with a brief that names the version, the release branch and the report file `docs/reviews/release/<NN>-release-<version>.md`. A hook lets the release agent start only after the user typed /release.
4. When it reports back, start the `release-reviewer` agent on the same branch, with the report file `docs/reviews/release/<NN>-release-reviewer-<version>.md`.
5. If the verdict is NO-GO, send each finding to its owner through the usual route (the Orchestrator, or the owning agent) and run the Release Reviewer again once they're fixed.
6. On GO, tell the user the verdict in a few lines and give them the exact commands to commit, tag and open the pull request. Never tag, push, merge or deploy yourself: those steps are the user's.
