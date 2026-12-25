# EDU MIND EGY — Security Specification (Phase 0)

## 1. Data Invariants
1. **No Self-Assigned Admin**: Users may only register as `student` or `teacher`; only `admins/{uid}` or verified `saiddezel1@gmail.com` holds `admin` privileges.
2. **PII Isolation**: Email, phone, age, and personal bio reside strictly inside `/users/{uid}/private/info` readable only by the owner or admin.
3. **Immutable Ownership**: `uid`, `teacherId`, `studentId`, `ownerId`, and `createdAt` can never change on update.
4. **Server Timestamps**: All `createdAt` and `updatedAt` fields must match `request.time`.
5. **Single-Claim XP Proofs**: Mission claim documents use deterministic ID `${uid}_${missionId}_${periodKey}` and disallow updates/deletes by clients.
6. **Group-Bound Live Calls**: WebRTC signaling (`callSignals`) and live chat (`callChat`) require either the group's teacher or an approved group member.
7. **Strict Key & Size Bounds**: Every `create` verifies `hasAll` + `hasOnly`, every `update` verifies `affectedKeys().hasOnly(...)`, and every string/list has an explicit `.size()` limit.
8. **Exam Integrity**: Only the owning teacher or admin may mutate exams/questions. Students can only create/update their own submission and cannot modify scores once status reaches `graded`.

## 2. The "Dirty Dozen" Malicious Payloads (Must All Yield PERMISSION_DENIED)
1. **Self-Admin Registration**: `POST /users/attacker` with `{ role: "admin", ... }`.
2. **Role Escalation Update**: `PATCH /users/student1` with `{ role: "teacher" }`.
3. **Spoofed Admin Email**: Auth token with `email: "saiddezel1@gmail.com", email_verified: false` reading `/aiUsage`.
4. **Cross-User PII Read**: `GET /users/victim/private/info` as another authenticated student.
5. **Shadow Field Injection**: `POST /groups/g1` adding `{ isVerified: true }`.
6. **ID Poisoning**: `POST /groups/<1500-char-id>` with oversized invalid document ID.
7. **Unauthorized Group Call Hijack**: Non-member posting `type: "mute_all"` to `/groups/g1/callSignals/sig1`.
8. **Unbounded Array / String Overflow**: Creating `ExamQuestion` with `text` > 3000 chars or `options.size() > 10`.
9. **Spoofed Timestamp**: Creating a group with client-forged `createdAt: "1999-01-01"`.
10. **Duplicate Mission Claim / Forged UserId**: Writing `/missionClaims/other_m1_2026` with `userId: "victim"`.
11. **Terminal State Mutation**: Student updating a `submissions/{id}` document where existing `status == "graded"`.
12. **Blanket List Scraping**: Running un-scoped `list` on `/submissions` or `/notifications` belonging to other users.
