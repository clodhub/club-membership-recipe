# Club Membership evaluation

This package is unreviewed. No test or application build result is claimed.

1. Select the club name, data-file name and mode through the recipe questions.
2. Resolve and install the recipe with the `memory-records` provider in the `records` slot.
3. Use Node 26.5 or later in the 26 release line. From the installed application, run `node club.mjs`.
4. Open `http://localhost:8080`. Add members and events, register a member and record attendance.
5. Use Export records to retain a newline-delimited copy before removal or provider migration.

The server listens only on this computer. `PORT` selects another port between 1024 and 65535.

## Real content

Remove the marked example records before selecting live-content mode. Supply a real club name and an access token of at least 24 characters in the environment variable named by `adminTokenEnv`, normally `CLUB_ADMIN_TOKEN`. Enter that token in the browser's access-token field. The token is not stored in the recipe or browser storage.

Live-content mode is not a production-readiness claim. Remote hosting, multiple server processes, payment collection, email, public sign-up and identity-provider integration are not included.

## Replacing storage

`records` uses records-class 1.1.0. `mongodb-records` is an alternative implementation of that class; supplying its account settings and importing the exported records is separate owner work. This substitution has not been exercised for this recipe.
