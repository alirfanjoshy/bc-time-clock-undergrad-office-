const fs = require('fs');
const path = require('path');
const PDFDocument = require(require.resolve('pdfkit', { paths: [path.join(__dirname, '../backend')] }));
const out = path.join(__dirname, '../output/pdf');
fs.mkdirSync(out, { recursive: true });
function document(file, title, pages) {
 const d = new PDFDocument({size:'LETTER', margin:48, bufferPages:true, info:{Title:title, Author:'BC Time Clock'}});
 d.pipe(fs.createWriteStream(path.join(out,file)));
 const p = text => { d.fillColor('#253341').font('Helvetica').fontSize(11).text(text,48,d.y,{width:516,lineGap:4}); d.moveDown(.65); };
 const h = text => { d.fillColor('#000000').font('Helvetica-Bold').fontSize(14).text(text,48,d.y,{width:516}); d.moveDown(.45); };
 pages.forEach((page,i) => {
  if(i) d.addPage();
  d.fillColor('#7b1935').font('Helvetica-Bold').fontSize(9).text('BROOKLYN COLLEGE  /  UNDERGRADUATE RECRUITMENT OFFICE',48,38);
  d.fillColor('#000000').font('Helvetica-Bold').fontSize(25).text(page.title,48,72,{width:516}); d.moveDown(.6);
  for(const block of page.blocks) { if(block.h) h(block.h); if(block.p) p(block.p); }
  if(d.y>708) throw new Error('Page overflow: '+page.title+' '+d.y);
 });
 const range = d.bufferedPageRange();
 if(range.count!==pages.length) throw new Error('Unexpected automatic page break');
 for(let i=0;i<range.count;i++) { d.switchToPage(i); d.font('Helvetica').fontSize(8).fillColor('#62707a').text('Phone verification edition | November 28, 2026',48,744,{lineBreak:false});d.text(`${i+1} / ${range.count}`,520,744,{lineBreak:false}); }
 d.end();
}
document('BC-Time-Clock-Face-Verification-Manual.pdf','BC Time Clock User Manual',[
{title:'BC Time Clock user manual',blocks:[
{p:'For employees and supervisors using the PC time clock with phone face and workplace verification.'},
{h:'The daily flow',p:'Sign in on the authorized office PC with your email and password. Scan your personal QR with your phone. The phone checks your location and face. Return to the PC and click Clock In within 60 seconds after verification passes.'},
{h:'What has changed',p:'This version does not ask you to set up Microsoft Authenticator or enter its six-digit codes. Your password is still required. The face check authorizes attendance after sign-in; it does not replace your account password or protect every administrative action.'},
{h:'What you need',p:'An active employee account, an authorized office PC, and an iPhone or Android phone with a working front camera and location services. Open the phone link in Safari or Chrome, allow camera and precise location access, and stay at the registered workplace. No separate phone app installation is required.'},
{h:'Find the right instructions',p:'Page 2: first-time face registration. Page 3: everyday clock-in and timesheets. Page 4: supervisor setup and approval. Page 5: troubleshooting and privacy.'},
{h:'Before the first shift',p:'Ask the supervisor for the office app address and confirm the PC is ready. Register your face and obtain approval before you need to clock in. Use your own account and check that the phone displays your name.'}
]},
{title:'Register your face once',blocks:[
{h:'1  Open your personal QR',p:'Sign in on the authorized PC. Open Home or My Time Clock, depending on the layout. Under Verify with your phone, select Show My QR. If a QR has expired, select Get a New QR. Leave that PC tab open.'},
{h:'2  Open the phone verification page',p:'Use your phone camera to scan the QR and open the link. Check the employee name. If it is not yours, close the page and sign in to your own account on the PC.'},
{h:'3  Confirm the workplace',p:'Tap Allow & Check Location and grant location permission. Wait for Location passed. The phone is checked against the workplace assigned to the PC; simply scanning the QR is not enough.'},
{h:'4  Complete the guided scan',p:'Read and select the camera-consent checkbox, then tap Start Guided Scan. Hold the phone at eye level in even lighting. Center your face in the oval, look forward, make the requested gentle head turn, and look forward again. The app captures each steady pose automatically.'},
{h:'5  Submit the registration',p:'After all three steps are complete, tap Register My Face. Wait for the submission result. Scan complete by itself means the photos are ready; it does not mean registration has been saved.'},
{h:'6  Obtain supervisor approval',p:'If the phone says your registration awaits approval, ask your supervisor to confirm your identity in person and activate it. After approval, get a fresh QR and complete the daily verification on page 3. Registration does not clock you in.'}
]},
{title:'Record your work time',blocks:[
{h:'Clock in at the start of a shift',p:'1. Sign in on the authorized office PC with your own email and password.\n2. Show your personal QR and scan it with your phone.\n3. Confirm your name, pass the location check, and consent to the camera check.\n4. Tap Start Guided Scan and follow the live prompts.\n5. Tap Verify & Unlock PC Clock In and wait for Verified.\n6. Return to the PC and click Clock In within 60 seconds.\n7. Confirm the PC shows Clocked In and a start time.'},
{h:'Keep the PC tab open',p:'Verification belongs to the current sign-in and PC session. Refreshing the PC or requesting another QR may invalidate the previous check. If the unlock expires, get a new QR and verify again. Attendance begins when the PC clock-in is saved, not when the phone scan starts.'},
{h:'Clock out',p:'At the end of your shift, use Clock Out on the PC and wait for the updated status. The current flow does not require another phone face scan for clock-out. Signing out of your account does not clock you out.'},
{h:'Review and download your timesheet',p:'Open Timesheet or My Timesheet. Check dates, start times, end times, and totals. Expand Download a PDF timesheet, choose the available period settings, and select Download Filled PDF. Download Blank Form produces an unfilled form.'},
{h:'Correct an attendance problem',p:'Tell your supervisor promptly if you missed a clock-in, forgot to clock out, or see an incorrect entry. Give the date and actual working times. Supervisors use the authorized timesheet correction process; do not use another employee account.'}
]},
{title:'Supervisor setup and approval',blocks:[
{h:'Configure the actual workplace',p:'Open Verification Review and expand Workplace configuration. Enter the office name, latitude, longitude, permitted radius in metres, and accuracy settings. Latitude is the first coordinate; longitude is the second. Preserve minus signs where shown. Select Active and Save workplace. Use the real office location, not a demonstration location.'},
{h:'Authorize each office PC',p:'Expand Office kiosk stations. Choose the workplace, enter a recognizable station name, and select Register station. Store its one-time credential privately. On that PC, use Authorize this PC for employee clock-in, or enter the station credential in the PC authorization area. Never use an employee password as a station credential.'},
{h:'Keep the authorized tab available',p:'PC authorization currently belongs to the browser tab session. Sign out and let the employee sign in in the same tab. A new browser, a closed session, or cleared browser storage can require authorization again. Deactivate a lost or retired station.'},
{h:'Activate an employee enrollment',p:'Confirm the employee identity in person. In Verification Review, scroll below the attempts table and expand Face enrollment approvals. Find the employee marked Pending, click Activate, enter a truthful identity-confirmation note, and click OK. Confirm the enrollment changes to Active.'},
{h:'Understand the two pending states',p:'PENDING in the attempts table is not proof that enrollment was submitted. Face enrollment approvals is the section used to activate a saved registration. Flag marks an attempt for review; it does not activate a face.'},
{h:'Reenrollment and attendance support',p:'To replace an enrollment, deactivate it first, then have the employee register again and confirm their identity before activation. Use Edit Timesheets for authorized attendance corrections, Reports for exports, and Audit Logs to review recorded actions.'}
]},
{title:'Troubleshooting and privacy',blocks:[
{h:'The QR or phone page does not open',p:'Get a new QR on the PC and close the old phone tab. Checks expire after three minutes. If the site or tunnel is unavailable, contact the supervisor; repeating the camera scan will not repair an unavailable server.'},
{h:'Location does not pass',p:'Allow precise location in the browser and phone settings. Stay at the registered workplace and try near a window. The supervisor should check the office coordinates and accuracy settings. Do not change the workplace to an unrelated location just to pass.'},
{h:'The scan will not capture or match',p:'Use Safari or Chrome, allow the front camera, keep only one face in view, and follow the live positioning prompts. Keep the phone still, use even light, and turn gently with both eyes visible. If it still fails, record the exact error and ask the supervisor for help.'},
{h:'The PC remains locked',p:'Check that registration is Active and the phone says Verified. Keep the original PC tab open. If the session expired or Authentication is required appears, sign in again and get a fresh QR. Do not assume hours were recorded until Clocked In appears.'},
{h:'What is stored',p:'Enrollment stores an encrypted face template. Camera images are processed by the server and are not saved by this flow. Verification records can include location evidence and review outcomes. Keep QR links, station credentials, and account passwords private.'},
{h:'What this system can and cannot do',p:'The guide uses a regular phone camera. It is not Apple Face ID and does not use Apple depth hardware. Head movement is a basic liveness check, and browser location is not a guarantee of physical presence. If you cannot complete verification, contact the supervisor for the authorized attendance-correction process.'}
]}]);
document('BC-Time-Clock-Demonstration-Script.pdf','BC Time Clock Demonstration Script',[
{title:'BC Time Clock demonstration',blocks:[
{p:'A speaking script for a 7 to 10 minute walkthrough with employees and supervisors. Read the SAY passages aloud and perform the SHOW actions on screen.'},
{h:'Prepare before presenting',p:'Use a demonstration environment with a supervisor account, an employee account, a configured workplace, and an authorized PC. Keep the employee face enrollment unregistered only if you intend to demonstrate first-time setup. Have the employee available to consent to the scan and a supervisor available for approval. Test the phone link and network first.'},
{h:'Keep the demonstration private',p:'Close password files, email, private reports, and unrelated windows. Do not project station credentials or a setup secret. Explain whether the account is a demo account. Avoid using real attendance records for practice. The PC and phone may need fresh sign-ins or QRs during the demonstration.'},
{h:'Opening  |  about 45 seconds',p:'SAY: Today I will show how we record attendance using the office PC and a phone. We sign in with email and password. The phone confirms our face and workplace location, then we finish clocking in on the PC. We no longer need an Authenticator code in this version.'},
{h:'Explain the roles',p:'SAY: Employees register and verify their own faces. Supervisors set up the office computers and confirm identity before activating an enrollment. The phone scan does not record a shift by itself. We always wait for Clocked In on the PC.'},
{h:'Show the starting screen',p:'SHOW: Open the office app, sign in as the demo employee, and open Home or My Time Clock. Point to Verify with your phone and Show My QR. Keep the same tab open.'}
]},
{title:'Demonstrate registration',blocks:[
{h:'Personal QR  |  about 45 seconds',p:'SHOW: Select Show My QR and scan it with the phone.\nSAY: This QR belongs to the employee signed in on this PC. On the phone I check my name before continuing. A new QR replaces the previous check, so I use the newest one.'},
{h:'Location  |  about 45 seconds',p:'SHOW: Tap Allow & Check Location and wait for Location passed.\nSAY: The phone checks whether I am within the workplace assigned to this PC. I allow precise location for this check. The phone does not determine where the office should be; the supervisor configures that location.'},
{h:'Guided scan  |  about 90 seconds',p:'SHOW: Let the employee read and select consent. Tap Start Guided Scan. Hold still, look forward, make the requested gentle turn, and return forward.\nSAY: The outline and instructions guide my position. The camera takes the three poses automatically when I am ready. This uses the phone camera and works through the mobile website; it is not Apple Face ID.'},
{h:'Save the registration',p:'SHOW: Tap Register My Face and wait for the pending-approval message.\nSAY: Capturing the poses was the first step. This button submits enrollment. I cannot clock in yet because the supervisor must confirm my identity and activate it.'},
{h:'Supervisor activation  |  about 60 seconds',p:'SHOW: Sign in as the demo supervisor. Open Verification Review, scroll to Face enrollment approvals, and find the employee. After confirming identity, click Activate, enter a truthful note, and confirm Active.\nSAY: The attempts table and enrollment approvals are different. I activate the saved enrollment here, not with the Flag button. This approval is needed for first-time setup and for a replacement enrollment.'}
]},
{title:'Demonstrate daily attendance',blocks:[
{h:'Verify and clock in  |  about 90 seconds',p:'SHOW: Sign back in as the employee in the authorized PC tab. Get a fresh QR, pass the phone location check, scan the face, and tap Verify & Unlock PC Clock In. When Verified appears, click Clock In on the PC within 60 seconds.\nSAY: My face is already approved, so this is the daily verification. The phone unlocks the action. The PC records the start time only when I click Clock In and the server confirms it.'},
{h:'Confirm the saved shift',p:'SHOW: Point to Clocked In and the start time.\nSAY: This is the confirmation I look for before I begin. A successful face scan alone is not a saved attendance entry.'},
{h:'Clock out and review  |  about 60 seconds',p:'SHOW: End the demonstration shift with Clock Out, then open My Timesheet and show the saved entry. Expand Download a PDF timesheet and demonstrate Download Filled PDF using demo data.\nSAY: At the end of my shift I clock out and check my hours. Signing out does not end a shift. If an entry is wrong, I ask my supervisor to correct it.'},
{h:'If something fails during the presentation',p:'SAY: The system has not confirmed this step, so I will not claim the shift is recorded. We can get a fresh QR for an expired check, correct permissions for camera or location problems, or ask the supervisor to investigate the exact message. We do not bypass verification or use someone else\'s account.\nSHOW: Read the actual error. If the server is unavailable, pause the live demonstration and explain the remaining steps.'},
{h:'Closing  |  about 30 seconds',p:'SAY: Remember the sequence: sign in on the PC, verify your face and location on the phone, then click Clock In on the PC. Register once and obtain supervisor approval first. Always check the saved clock status and review your timesheet. What would you like me to demonstrate again?'}
]}]);
