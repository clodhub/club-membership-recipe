# Club Membership

## Purpose and facilities
A local club application for member records, events with capacity limits, registration and attendance. It uses the records component through its public interface and needs no paid account.

Facilities: club membership, events, attendance and portable records.

## Scenarios and presentation
A reading group keeps its member list and meeting attendance. A cycling club registers members for limited-capacity rides. The default example contains one clearly marked member and event.

## User inputs
Choose the club name, data-file name, demonstration or live-content mode, and the environment-variable name holding an access token.

## Integration
The `records` slot supplies `openRecords` through `components/records/server/index.ts`. The application uses collection operations and the class's newline-delimited export. It does not patch its provider or require a framework.

## Infrastructure
Node 26.5, one process, one local data folder, and a browser. The server binds to 127.0.0.1 only. No payments, email, hosted database or account setup is performed.

## Verification
Evaluation publication. Tests and application builds have not been run. Declared package checks cover recipe metadata and public-interface references; they do not establish application behaviour.

## Updates and removal
The declared `data/` runtime folder is preserved by compatible updates. Export records before changing providers or removing the application. Example seeding is recorded once, so deleting example records does not recreate them.
