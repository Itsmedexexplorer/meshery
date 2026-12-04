# Fork-only native Ubuntu validation

This branch validates the reviewed patches for meshery/meshery#24926 and meshery/meshery#24927 against upstream bdafbe04f16dcc53c9ff4f3b8d8bfaafb9403087.

The workflow uses a standard public Ubuntu runner, a read-only job token, and no repository secrets. It checks Playwright discovery without launching a browser, then tests the Husky installer in disposable repositories and archives. It puts the exact transcripts in the job log as a compressed bundle. This branch is solely for validation and has no upstream pull request.

Codex assisted with the workflow and test harnesses.
