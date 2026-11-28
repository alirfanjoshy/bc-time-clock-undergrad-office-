import '../config/env.js';
import { cleanupVerificationEvidence } from '../verification/cleanup.js';
import { prisma } from '../config/prisma.js';
try { console.log(await cleanupVerificationEvidence()); }
catch { console.error('Verification evidence cleanup failed. Check database connectivity and configuration.'); process.exitCode = 1; }
finally { await prisma.$disconnect(); }
