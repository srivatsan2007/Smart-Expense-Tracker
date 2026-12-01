'use strict';

// Extension point for a FUTURE, LEGITIMATE, USER-AUTHORISED financial data integration.
//
// TODAY THERE ARE NO PROVIDERS. RupeeRise cannot verify a UPI payment and cannot read anyone's bank
// transaction history. Every record is manual entry (`source: 'manual'`, `verification: 'user_entered'`),
// and the API never lets a client set those two fields.
//
// What an integration would look like (e.g. RBI Account Aggregator via a licensed FIU, or a bank/PSP API
// the user explicitly connects with their own consent):
//
//   provider = {
//     id: 'account_aggregator',                  // stored as record.source
//     async startConsent(userId)   -> { redirectUrl }          // user grants consent at THEIR provider
//     async fetchTransactions(userId, { from, to }) -> [{ externalRef, amount, direction, transactionAt, counterparty, upiRef? }]
//     async revokeConsent(userId)
//   }
//
// Imported items would be written server-side through the same upiService (so duplicate detection, the
// per-user reference lock and linking all keep working), with `source: provider.id` and
// `verification: 'bank_confirmed'`. Nothing in the UI may say "verified" unless verification says so.
// Consent, token storage and data-retention rules belong to that integration's own design review.

const providers = new Map();
const REQUIRED = ['startConsent', 'fetchTransactions', 'revokeConsent'];

const registerProvider = (provider) => {
  if (!provider || typeof provider.id !== 'string' || !/^[a-z][a-z0-9_]{2,30}$/.test(provider.id)) throw new Error('Provider needs a lowercase id');
  if (provider.id === 'manual') throw new Error('"manual" is reserved for user-entered records');
  REQUIRED.forEach((m) => { if (typeof provider[m] !== 'function') throw new Error(`Provider must implement ${m}()`); });
  providers.set(provider.id, provider);
};

const listProviders = () => [...providers.keys()];
const getProvider = (id) => providers.get(id) || null;

module.exports = { registerProvider, listProviders, getProvider };
