# Patient User Guide

Welcome to VacciChain! This guide will help you view and manage your vaccination records on the blockchain.

## Table of Contents

- [Getting Started](#getting-started)
- [Connecting Your Wallet](#connecting-your-wallet)
- [Viewing Your Records](#viewing-your-records)
- [Exporting Your Certificate](#exporting-your-certificate)
- [Sharing Your Status](#sharing-your-status)
- [What Is Public and What Is Private](#what-is-public-and-what-is-private)
- [Consent: Granting, Updating, and Revoking](#consent-granting-updating-and-revoking)
- [Lost or Compromised Wallet](#lost-or-compromised-wallet)
- [Troubleshooting](#troubleshooting)

---

## Getting Started

VacciChain stores your vaccination records as **soulbound NFTs** on the Stellar blockchain. This means:

- ✅ **Your records are yours** — Only you can access them
- ✅ **Tamper-proof** — Records cannot be forged or altered
- ✅ **Portable** — Your records follow you, not tied to any institution
- ✅ **Verifiable** — Anyone can verify your status instantly

### What You'll Need

1. **Freighter Wallet** — A browser extension for managing Stellar assets
   - Download from [freighter.app](https://www.freighter.app/)
   - Available for Chrome, Firefox, Edge, and Brave

2. **A Stellar Account** — Created automatically when you install Freighter

3. **Internet Connection** — To access the VacciChain application

---

## Connecting Your Wallet

### Step 1: Install Freighter

1. Visit [freighter.app](https://www.freighter.app/)
2. Click "Download" and select your browser
3. Follow the installation prompts
4. Create a new wallet or import an existing one
5. **Important**: Save your recovery phrase in a safe place

### Step 2: Switch to Testnet (if applicable)

If you're testing VacciChain on testnet:

1. Open Freighter
2. Click the network selector (top-right)
3. Select "Testnet"
4. Your wallet will now show testnet assets

### Step 3: Connect to VacciChain

1. Visit the VacciChain application
2. Click "Connect Wallet" on the landing page
3. Freighter will prompt you to approve the connection
4. Click "Approve"
5. You'll be redirected to your Patient Dashboard

**Screenshot**: Landing page with "Connect Wallet" button

---

## Viewing Your Records

### Patient Dashboard

Once connected, you'll see your Patient Dashboard with:

- **Your Wallet Address** — Your unique Stellar identifier
- **Vaccination Records** — All your vaccination NFTs
- **Record Details** — Vaccine name, date administered, issuer

### Understanding Your Records

Each vaccination record shows:

| Field | Meaning |
|-------|---------|
| **Vaccine Name** | Type of vaccine (e.g., COVID-19, Influenza) |
| **Date Administered** | When you received the vaccine |
| **Issuer** | Healthcare provider who issued the record |
| **Token ID** | Unique blockchain identifier |

### Example Record

```
Vaccine: COVID-19 (Pfizer-BioNTech)
Date: March 15, 2026
Issuer: City Health Department
Status: ✅ Verified on blockchain
```

**Screenshot**: Patient dashboard showing vaccination records

---

## Exporting Your Certificate

### Generate a Certificate

1. On your Patient Dashboard, click "Export Certificate"
2. Select the vaccination record you want to export
3. Choose format:
   - **PDF** — For printing or email
   - **JSON** — For digital verification
4. Click "Download"

### What's Included

Your certificate contains:

- Your name and wallet address
- Vaccine details (name, date, issuer)
- Blockchain verification link
- QR code for quick verification

### Using Your Certificate

- **Travel**: Show to border agents or airlines
- **Employment**: Provide to employers requiring proof
- **Education**: Submit to schools or universities
- **Healthcare**: Share with medical providers

**Screenshot**: Export certificate dialog

---

## Sharing Your Status

### Public Verification Link

You can share a link that allows others to verify your vaccination status:

1. On your Patient Dashboard, click "Share Status"
2. Copy the verification link
3. Share via email, messaging, or QR code
4. Others can verify your status without accessing your full records

### What Others Can See

When someone verifies your status, they see:

- ✅ Whether you are vaccinated
- ✅ Number of vaccination records
- ✅ Vaccine names and dates (if you allow)
- ❌ Your wallet address (hidden)
- ❌ Your personal information

### Privacy Controls

1. Click "Privacy Settings"
2. Choose what information to share:
   - [ ] Show vaccine names
   - [ ] Show dates
   - [ ] Show issuer information
3. Click "Save"

**Screenshot**: Share status dialog with privacy options

---

## What Is Public and What Is Private

VacciChain keeps two kinds of information in two different places. Understanding the difference helps you decide what to share.

### Stored on the blockchain (public)

These items are written to the Stellar blockchain and can be read by anyone who knows where to look:

- Your **wallet address** (a public identifier, like an account number)
- The **token ID** of each vaccination record
- The **vaccine name**, **date administered**, and **issuer** attached to each record
- The fact that a record exists and whether it has been **revoked** by the issuer

Blockchain data is permanent and cannot be edited or deleted. Treat your wallet address as public information.

### Stored off-chain (private)

These items are kept in VacciChain's off-chain database and are only returned to you when you are signed in with your wallet:

- Your **name** and contact details
- Your **consent settings** (what you have chosen to share)
- **Verification links** you have generated and their access history
- Any **notes or metadata** your healthcare provider added that are not part of the on-chain record

Off-chain data is not written to the blockchain and is not visible to the public. It is protected by access controls and is only shared according to the consent choices described below. For full details, see the [Privacy Policy](./privacy-policy.md).

### What a verifier sees

When someone opens a verification link you shared, they see only what your consent settings allow. By default, a verifier sees that a valid record exists and the vaccine name and date. Your name, contact details, and wallet address are not shown unless you explicitly enable them.

---

## Consent: Granting, Updating, and Revoking

Consent controls who can see your off-chain details and which fields a verification link reveals. You manage it from **Privacy Settings** on your Patient Dashboard.

### Granting consent

1. Open **Privacy Settings**
2. Choose the fields you want to share (for example, vaccine names, dates, issuer information)
3. Optionally set an expiry for the consent
4. Click **Save**

Your consent is recorded off-chain and takes effect immediately for any verification link you create or open after saving.

### Updating consent

1. Open **Privacy Settings**
2. Change your selections
3. Click **Save**

Updates apply to verification links you generate after the change. Links that were already shared keep the settings that were active when they were created until they expire or you revoke them. To apply new settings to an existing link, revoke the old link and create a new one.

### Revoking consent

1. Open **Privacy Settings**
2. Turn off the fields you no longer want to share, or click **Revoke** on a specific verification link
3. Click **Save**

Revocation takes effect immediately for new verification requests. A verifier who already downloaded or screenshotted information before you revoked it will still have that copy — revocation cannot reach back in time.

### What consent cannot change

- **On-chain records cannot be deleted.** Revoking consent hides off-chain details and stops new verification links from working, but the vaccination record itself (token ID, vaccine name, date, issuer) remains on the blockchain permanently.
- **Revocation is not deletion.** If you believe a record was issued in error, ask the issuing healthcare provider to revoke it on-chain. A revoked record is marked as revoked but is still visible as a historical entry.
- **Consent does not affect the issuer's records.** Your healthcare provider keeps its own medical records under its own policies.

---

## Lost or Compromised Wallet

Your wallet is the key to your records. How you recover depends on whether you still have your recovery phrase.

### If you lost access to your device but have your recovery phrase

1. Install Freighter on a new device or browser
2. Choose **Import existing wallet**
3. Enter your 12- or 24-word recovery phrase
4. Set a new password
5. Connect to VacciChain — your records will appear automatically because they are tied to your wallet address, not your device

Your consent settings and verification links are stored off-chain against your wallet address, so they are restored when you reconnect with the same wallet.

### If you lost your recovery phrase

VacciChain cannot recover your recovery phrase, reset it, or access your wallet on your behalf. There is no "forgot password" for a blockchain wallet.

- If you still have access to the wallet on another device or browser, immediately move your records' control to a new wallet (see below) and stop using the old one.
- If you have no access at all, the records remain on the blockchain but you cannot sign in to view or share them. Contact your healthcare provider — they can issue new records to a new wallet address you control.

### If you think your wallet is compromised

1. **Create a new wallet** in Freighter and save its recovery phrase somewhere safe and offline
2. **Do not reuse the old recovery phrase** — anyone who has it can still use the old wallet
3. **Contact your healthcare provider** and ask them to issue your records to your new wallet address
4. **Revoke any verification links** you shared from the old wallet, if you can still sign in to it
5. **Review your consent settings** on the new wallet and grant only what you need

### What VacciChain can and cannot do

- ✅ We can help you understand what is on-chain and what is off-chain
- ✅ We can guide you through contacting your issuer to reissue records
- ❌ We cannot recover, reset, or transfer a wallet for you
- ❌ We cannot delete on-chain records or move them to a different wallet address
- ❌ We cannot see your recovery phrase or private keys

---

## Troubleshooting

### "Wallet Not Connected"

**Problem**: The app says your wallet is not connected.

**Solution**:
1. Check that Freighter is installed and open
2. Verify you're on the correct network (Testnet or Mainnet)
3. Click "Connect Wallet" again
4. Approve the connection in Freighter

### "No Records Found"

**Problem**: You don't see any vaccination records.

**Solution**:
1. Verify you're using the correct wallet address
2. Check that you're on the correct network
3. Wait a few moments for records to load
4. Refresh the page
5. Contact your healthcare provider to issue a record

### "Transaction Failed"

**Problem**: An action (like exporting) failed.

**Solution**:
1. Check your internet connection
2. Verify you have sufficient Stellar balance (minimum 1 XLM)
3. Try again in a few moments
4. If the problem persists, contact support

### "Freighter Not Responding"

**Problem**: Freighter is not responding to connection requests.

**Solution**:
1. Close and reopen Freighter
2. Restart your browser
3. Reinstall Freighter if the problem persists
4. Check [Freighter support](https://www.freighter.app/support)

### "Certificate Export Not Working"

**Problem**: You cannot export your certificate.

**Solution**:
1. Ensure you have at least one vaccination record
2. Check that your browser allows downloads
3. Try a different browser
4. Contact support if the problem persists

---

## Security Tips

### Protect Your Wallet

- ✅ **Never share your recovery phrase** — Anyone with it can access your wallet
- ✅ **Use a strong password** — At least 12 characters with mixed case and numbers
- ✅ **Keep Freighter updated** — Enable automatic updates
- ✅ **Verify URLs** — Always check you're on the official VacciChain site

### Verify Records

- ✅ **Check the issuer** — Ensure records come from trusted healthcare providers
- ✅ **Verify dates** — Confirm vaccination dates match your records
- ✅ **Use blockchain verification** — Click the verification link to confirm on-chain

---

## Frequently Asked Questions

**Q: Is my data private?**  
A: Partly. The vaccination record itself (token ID, vaccine name, date, issuer) is public on the blockchain. Your name, contact details, consent settings, and verification links are stored off-chain and are only shared according to your consent choices. See [What Is Public and What Is Private](#what-is-public-and-what-is-private) and the [Privacy Policy](./privacy-policy.md).

**Q: Can I lose my records?**  
A: The on-chain record stays on the Stellar blockchain permanently. You can view and share it as long as you can sign in with the wallet that holds it.

**Q: What if I lose my wallet?**  
A: If you have your recovery phrase, you can restore your wallet on any device and your records will reappear. Without the recovery phrase, VacciChain cannot recover the wallet — ask your healthcare provider to issue new records to a new wallet. See [Lost or Compromised Wallet](#lost-or-compromised-wallet).

**Q: Can I delete my records?**  
A: No. Records are permanent on the blockchain and cannot be deleted. You can revoke consent to stop sharing off-chain details, and you can ask the issuing healthcare provider to revoke the record on-chain.

**Q: How much does this cost?**  
A: VacciChain is free. You only pay minimal Stellar network fees (typically <$0.01).

**Q: Can I use this on mobile?**  
A: Yes, if your mobile browser supports Freighter (iOS Safari, Android Chrome).

---

## Getting Help

- **Email**: support@vaccichain.example.com
- **Discord**: [Join our community](https://discord.gg/vaccichain)
- **GitHub Issues**: [Report a bug](https://github.com/dev-fatima-24/VacciChain/issues)

---

## Next Steps

- [View the Issuer Guide](./user-guide-issuer.md) if you're a healthcare provider
- [Read the Privacy Policy](./privacy-policy.md) for how data is stored and shared
- [Learn about Stellar](https://developers.stellar.org/learn) for technical details
- [Verify someone's status](../README.md#verification) using the public verification endpoint
