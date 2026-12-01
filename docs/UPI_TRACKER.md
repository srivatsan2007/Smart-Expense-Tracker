# UPI Payment Reference Tracker

A manual record-keeping feature: users note down the reference number of a UPI payment, attach their own
screenshot/receipt, and link it to an expense or income.

## Integration limitation (read this first)

RupeeRise **does not** verify UPI payments and **does not** access bank accounts, UPI apps or transaction
history. Every field is typed by the user; every record is stored as `source: "manual"`,
`verification: "user_entered"`, and the API ignores any attempt by a client to set those fields.
Screens and exports say so. Receipts are **never** OCR'd or parsed. See `backend/services/upi/providers.js`
for the seam where a legitimate, user-authorised integration (e.g. an RBI Account Aggregator FIU) could be
added later without changing the data model.

## Data model (Firestore, additive)

| Collection / field | Purpose |
|---|---|
| `upiTransactions/{id}` | One record: `user, direction (outgoing/incoming), amount, upiRef, upiRefNormalized, app, counterparty, upiId, transactionAt, status (success/pending/failed), notes, category, linkedType, linkedId, attachments[], source, verification, createdAt, updatedAt` |
| `upiRefIndex/{uid}_{sha256(ref)[:40]}` | Uniqueness lock, created **inside the same transaction** as the record. This is what makes duplicate detection race-proof |
| `expenses.upiTransactionId`, `salaries.upiTransactionId` | Optional back-pointer (absent on all existing documents) |
| `salaries.paymentMethod`, `salaries.incomeCategory` | Optional, new |

No composite indexes are required (queries are single-field or equality-only). The server uses the Admin SDK;
if you maintain Firestore security rules, keep the two new collections client-denied.
Run `node backend/migrations/001_upi_tracker.js` (dry run) / `--apply` for an integrity check + backfill.

## Behaviour rules

* **Reference is optional.** When present it is trimmed, de-spaced and upper-cased, then checked against the
  same user's records. A duplicate is rejected with HTTP 409 + the existing record; nothing is written.
  The form also checks live while typing.
* **Totals count successful payments only.** Pending is reported separately; failed is excluded.
* **Failed payments cannot be linked** to an expense/income (no money moved).
* **Linked records:** the UPI amount always equals the expense/income amount (edit it there; edits sync).
  Deleting an expense/income keeps the UPI proof as an unlinked record. Deleting a UPI record keeps the expense.
* **Linking an existing expense/income** requires matching amounts and direction (outgoing->expense, incoming->income).

## Receipts

JPG / PNG / WEBP / PDF, max 5 MB, max 3 per record. Type is decided by magic bytes. Stored under
`backend/private_uploads/upi/<uid>/<random>` (never a static folder), streamed only through
`GET /api/upi/:id/attachments/:attId` after an ownership check, with `nosniff`, `no-store` and a sandboxing CSP.

| Env var | Purpose |
|---|---|
| `UPI_RECEIPT_KEY` | 32-byte key (64 hex chars) enabling AES-256-GCM encryption at rest. **Strongly recommended.** Losing it makes stored receipts unreadable |
| `UPI_UPLOAD_DIR` | Where files go. **On Render's free plan the disk is ephemeral**: mount a persistent disk and point this at it, or use Firebase Storage |
| `UPI_STORAGE_DRIVER=firebase` + `FIREBASE_STORAGE_BUCKET` | Store in Firebase Storage instead (requires `admin.initializeApp` to have credentials with storage access) |

## API (all routes require a Firebase ID token)

```
GET    /api/upi?q&direction&app&status&from&to&minAmount&maxAmount&linked&sort&page&limit
GET    /api/upi/summary
GET    /api/upi/check-reference?ref=&excludeId=
GET    /api/upi/report?format=json|csv|excel|pdf&from&to
POST   /api/upi                      { ...fields, alsoRecord? | linkTo:{type,id} }
GET|PUT|DELETE /api/upi/:id
GET    /api/upi/:id/linkable         candidate expenses/incomes (same amount, unlinked)
POST|DELETE /api/upi/:id/link        { type:"expense"|"income", targetId }
POST   /api/upi/:id/attachments      multipart field "file"
GET|DELETE /api/upi/:id/attachments/:attId
```

Existing endpoints accept an optional `upi` object: `POST /api/expenses`, `PUT /api/expenses/:id`,
`POST /api/salaries`, `PUT /api/bills/:id/pay` (only with `paymentMethod: "UPI"`). Omit it and they behave exactly as before.

## Tests

```
npm run test:upi        # 81 backend tests (in-memory Firestore, no credentials needed)
npm run test:upi:ui     # 13 component render tests (needs esbuild + react + react-dom)
```
