# AFX CALL — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **PII Isolation**: User email addresses and private settings exist exclusively under `/users/{userId}` (`allow read: if isOwner(userId) || isAdmin()`). Publicly discoverable directory entries under `/publicProfiles/{userId}` contain zero PII and enforce `resource.data.searchable == true` on `list`.
2. **Call Signaling Authority**: Only `callerId == request.auth.uid` may create `/calls/{callId}` (with initial status `'calling'` and a valid existing `calleeId`). Only `callerId` or `calleeId` may read, list, update, or attach ICE candidates. Terminal call states (`ended`, `rejected`, `missed`, `failed`, `busy`) are permanently locked.
3. **Private Chat & Transcript Isolation**: `/users/{userId}/transcripts/{transcriptId}` is strictly owner-only. `/conversations/{conversationId}/messages/{messageId}` is strictly participant-only via Master Gate `get()` on the parent conversation. Platform administrators are explicitly denied access to private transcripts and private chat messages.
4. **Temporal & Volumetric Integrity**: Every `createdAt` must equal `request.time` on create; every `updatedAt` must equal `request.time` on update. Every string enforces explicit `.size()` bounds and IDs enforce `^[a-zA-Z0-9_\-]+$`.
5. **Action-Based Updates & Anti-Update-Gap**: Every `allow update` begins with `isValid[Entity](incoming())` and strictly restricts changed keys via `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)

1. **PII Leak Attack**: Authenticated non-owner reads `/users/{victimUid}`.
2. **Private Profile Scraping**: Authenticated user queries `/publicProfiles` for a user with `searchable: false`.
3. **Shadow Field Injection**: Owner updates `/users/{uid}` injecting `{ isAdmin: true }` alongside `settings`.
4. **Call Hijacking**: Third-party user updates `/calls/{callId}` to accept or terminate someone else's call.
5. **Terminal State Resurrection**: Participant attempts to change `/calls/{callId}` from `status: 'ended'` back to `'connected'`.
6. **Admin Eavesdropping on Private Transcripts**: Admin attempts to `get` `/users/{uid}/transcripts/{tid}`.
7. **Admin Snooping on Private Chat**: Admin attempts to `get` `/conversations/{cid}/messages/{mid}` where admin is not a participant.
8. **Identity Spoofing in Chat**: Participant A creates a message in `/conversations/{cid}/messages/{mid}` with `senderId: participantB`.
9. **Timestamp Forgery**: User creates a message or call with a backdated client timestamp (`createdAt != request.time`).
10. **ID Poisoning**: User attempts to write `/calls/../../../admin` or a 300-character document ID.
11. **Value Poisoning on Whitelisted Update Field**: User updates `content` on an existing message with a 10,000-character string or non-string number.
12. **Unverified Admin Email Spoof**: User with `email: 'yguyhu191@gmail.com'` and `email_verified: false` attempts to modify `/serviceConfig/global`.
