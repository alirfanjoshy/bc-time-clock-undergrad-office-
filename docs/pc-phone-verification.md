# PC clock-in with mobile face verification

Implemented in the isolated staging demo, November 8, 2026. No production deployment or production data changes were made.

## Employee flow

1. A supervisor assigns a station to a workplace with its verified coordinates, radius, and maximum location accuracy. Authorize the PC using its station credential.
2. Employee signs into the PC. My Time Clock automatically creates a personal QR on an authorized PC.
3. Scan it with an iPhone or Android camera. `/face-check` is a dedicated responsive mobile web app; it has no attendance controls and requires no second login or installation.
4. Confirm the displayed employee name, allow precise location, consent to camera processing, and capture front / randomized left-or-right / front poses.
5. For first-time enrollment, tap Register My Face. A different supervisor must confirm identity in person and activate the encrypted template in Verification Review. Get a new personal QR afterward.
6. For an enrolled employee, tap Verify & Unlock PC Clock In. Successful server-side location, face and head-turn checks unlock the PC button for 60 seconds.
7. Click Clock In on the original PC. Attendance uses the PC click time. The phone never creates attendance.

Clock-out remains the existing PC action; the new requirement applies to clock-in. The old phone-direct clock-in flow is disabled when PC enforcement is enabled.

## Authorize the existing demo PC

If you already authorized `/kiosk`, refresh that page and click Continue to PC sign-in. Stay in that same tab and sign into the employee account; the new PC panel uses that tab's existing station credential.

Alternatively, register a station in Verification Review and click Authorize this PC for employee clock-in before signing out and signing in as the employee in that same tab. A supervisor can also paste the one-time station credential into the PC clock panel. Station credentials stay in session storage and are lost when the tab session ends. They are not sent to phones.

The public phone address comes from staging's `CLOCK_PUBLIC_URL`. A phone needs HTTPS; localhost on a phone does not refer to this computer. The current temporary tunnel requires the computer and server to remain running. If its hostname changes, update only staging's public URL and allowed CORS origins, restart, and generate a fresh QR.

## Protocol and enforcement

- Additive migration `20261108000000_pc_phone_verification` stores hashed PC and phone bindings, enrollment version, and consumption time on ClockVerification.
- `CLOCK_PC_VERIFICATION_REQUIRED=true` enables the gate in status responses and rejects legacy clock-in and direct phone attendance endpoints. Default is false. Staging enables it with `CLOCK_VERIFICATION_REQUIRED=false` so clock-out continues to work on the PC.
- PC start requires the authenticated employee, active station credential and a random per-component PC secret. The stored binding hashes both that secret and the access authorization, binding approval to that sign-in and tab flow.
- Each personal QR grants only a short-lived phone capability for that employee's enrollment/location/face check. It is not an account login token and cannot read timesheets, administer users, or clock attendance. The token travels in the URL fragment and then in a request header; it is removed from the address bar and not persisted on the phone.
- QR/check lifetime: three minutes. Issuing another QR invalidates earlier unused PC checks for the employee. Approval lifetime: 60 seconds. A refreshed PC panel creates a new flow.
- Final PC consumption rechecks account, station, workplace, location policy, face/head-turn success, enrollment version and expiry inside a transaction. Parallel retries return the same attendance entry. Another user or PC binding cannot consume the approval.
- No self-service exception bypass is exposed for this flow; a supervisor can use the existing authorized timesheet correction process when necessary.
- Raw camera frames are not retained. Face templates remain encrypted and require approval. Exact location evidence follows the existing retention cleanup policy. PC and phone binding hashes are excluded from review API responses.

Browser coordinates can be spoofed and can be inaccurate indoors. Three-frame head-turn checks are basic liveness, not certified presentation-attack protection. This implementation does not establish hardware identity of the PC or guarantee physical presence. A copied station credential can authorize another browser, so keep provisioning credentials private. Face accuracy on real employees must be assessed with consenting pilot users before production rollout.

## Validation

Backend builds and frontend typecheck/build pass. The disposable localhost PostgreSQL suite covers phone verification without attendance, required PC completion, one-use/idempotent consumption, cross-user and cross-session denial, expired/superseded QR, disabled stations, enrollment revocation, location policy changes, bad location/accuracy, face/head-turn failure, legacy bypass prevention and enrollment location/consent. Face outcomes in transaction tests are mocked; a separate vision smoke test loads real model weights and rejects a blank image.

Manual phone camera matching, location permission behavior, and supervisor approval must still be exercised by a consenting person. Use the demo employee; an administrator cannot approve their own face enrollment.

## Face loader correction — November 26

The custom TensorFlow loader now preserves the model signature. Without it, FaceRes returned terminal classification outputs but omitted the intermediate 1,024-value identity embedding, causing all clear faces to fail enrollment. A regression test uses a face crop from the library’s bundled demonstration image and requires a finite, nonzero 1,024-value descriptor plus a valid pose angle. No employee photographs are used or retained by the test.

## Guided phone scan — November 26

The phone now loads a same-origin face detector and landmarks model, shows an oval with positioning feedback, and automatically captures forward / gentle requested turn / forward. Each pose requires at least three accepted detections spanning 700 ms. Cancel, backgrounding, expiration, or withdrawn consent stops the camera. Submit remains explicit after capture. The guide does not compute identity embeddings; the server independently enforces identity, head movement, location, and supervisor approval.

Captures preserve up to 480×640 pixels instead of the former small portrait downscale. JPEG encoding stays within the existing request limit. Model files are served through a fixed `/face-guide/` allowlist. This is a regular camera scan, not Apple Face ID or depth-based liveness. Staging checks, 21 backend policy/vision tests, three client guidance tests, and both builds pass. Real phone usability and head-turn matching still require a consenting pilot scan; synthetic brightness/JPEG checks do not establish real-world match accuracy.

## Main app rollout

The November 28 code retires Authenticator login challenges and profile setup for all roles. Existing password checks and active-account checks remain. Old TOTP columns are retained for schema compatibility but are no longer used to challenge sign-in; the setup and enable routes are removed. This is not passwordless login: the phone face check gates PC attendance, not access to the rest of the signed-in app. Deploy this authentication change together with the intended phone-verification rollout.

Use the existing hosting build/start scripts: they install the locked face-engine dependencies, build the frontend with `/api`, and apply committed additive migrations. Preserve the host's existing secrets and database connection. Never run the staging seed or copy staging accounts, face templates, station credentials, home coordinates, or the temporary tunnel URL into production.

1. Confirm the live HTTPS origin and deployment repository before releasing. Review the existing deployed source so unrelated live changes are preserved.
2. Set a new persistent production `CLOCK_FACE_ENCRYPTION_KEY` (64 hex characters, generated privately), and set `CLOCK_PUBLIC_URL` to that live HTTPS origin. Keep the origin in `CORS_ORIGINS`. Keep both verification flags false during setup.
3. Deploy the code and migrations. Check `/health`, `/face-check`, and `/face-guide/blazeface.json`. Verify existing sign-in and timesheet access.
4. In Verification Review, configure actual office coordinates and radius, register each authorized PC, and authorize its browser. Production employees enroll their own faces and supervisors confirm identity in person before activation.
5. Enable `CLOCK_PC_VERIFICATION_REQUIRED=true`, leaving `CLOCK_VERIFICATION_REQUIRED=false`. Verify phone enrollment, supervisor activation, QR verification, and PC-only clock-in with a designated production pilot account before broader use.
6. If rollout fails, set `CLOCK_PC_VERIFICATION_REQUIRED=false` to restore the previous clock-in flow. Keep the additive tables and encryption key; do not reset the database or delete attendance records.
