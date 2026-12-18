# Home Finances

**Version 2.0.1 · Windows 10 and 11 · 64-bit**

Home Finances is a local desktop application for managing bank accounts, cards, investments and recurring payments. It imports OFX statements and compatible Microsoft Money backups. It also produces printable account statements and category reports.

This repository contains source code, build tools, interface assets and documentation. A fresh installation starts empty. You can build the Windows application by following [Build from source](#build-from-source).

- [User guide](#user-guide)
- [Reconciliation](#reconcile-a-statement)
- [Backup and recovery](#backup-and-recovery)
- [Microsoft Money import](#import-a-microsoft-money-backup)
- [Build from source](#build-from-source)
- [Repository privacy](#repository-privacy)

## User guide

### Install or upgrade

1. If you already use Home Finances, MyMoney or Harbour, save a password-protected backup of each important instance. Close the old application and keep the original data folder and Windows profile.
2. Extract the **Windows application ZIP** into a new folder. Open **Home Finances.exe** inside the extracted folder. Keep the executable, runtime files and `resources` together. If you downloaded the GitHub source ZIP, [build the application](#build-from-source) first.
3. Choose a private local data folder outside your source folder, installation folder and cloud sync folders. Choose **New instance** for a blank ledger. You can also restore an existing backup or import Microsoft Money during setup.
4. Select the instance name beneath **Home Finances** to switch or create instances. Each instance has its own institutions, accounts, categories, payee defaults and recurring payments.

Home Finances looks for existing MyMoney and Harbour location settings. It reopens the last instance and the last account viewed there, including its filters, search, page, sort order and scroll position. Before you open an account, it remembers the last section. Unsaved forms do not reopen.

Use one version at a time. Earlier releases may be unable to read newer reconciliation records. Keep a backup from before the upgrade.

### Choose the right file

| File or folder | Where to open it |
| --- | --- |
| Microsoft Money backup, `.mbf` | **Import Money backup** |
| Encrypted `.homefinances`, `.mymoney` or `.harbour` backup | **Backup & restore → Restore** |
| Automatic exit copy, `.hbrsnap` | **Backup & restore → View backups** in its original data folder |
| Bank or credit card statement, `.ofx` or `.qfx` | **Import OFX** inside the destination account |
| Existing Home Finances data folder | **Data location → Choose folder** |

Importing or restoring a backup creates a separate instance. Importing an OFX statement adds selected entries to the account you have open.

### Set up institutions and accounts

- Open **Institutions → New institution**. Enter the name, address, contact number, email and notes. Select an institution to edit it. Renaming the institution updates its linked accounts.
- Choose **Add account**, then select or enter an institution. Choose Current, Savings, Investment, Fixed Deposit, Government Debentures or Credit Card.
- Enter the account name and, where applicable, its number, sort code, IBAN and SWIFT code. The account heading shows only the last four characters of the number.
- Choose GBP, EUR or USD. GBP is the default. For a card, enter outstanding debt as a negative opening balance.
- Use the balance immediately before the first transaction as the opening balance. Enter amounts without thousands separators. The application stores amounts in minor currency units.
- Use the pencil beside the account name to edit its details. To move only that account to another institution, replace its institution name. Transactions and the OFX link remain with the account.

**Overview** groups balances by currency. Select an account bar to open its register. Each currency has a separate scale. Home Finances does not fetch exchange rates or combine different currencies into one total.

### Enter, transfer and find transactions

Choose **New transaction** at the bottom of the register. Enter the direction, date, amount, payee, category, description and reference. Enter positive amounts and use the transaction type to indicate money in or out.

Use **Transfer** for movements between your own accounts, including credit card payments. Select the source and destination. For a currency conversion, enter both the amount sent and the amount received. Match these entries when importing bank statements to avoid duplicates.

Click a row to expand or hide the description and reference. Use the **three dots** at the end of a row to edit it. You can delete an unreconciled transaction after confirmation. Deleting a transfer usually removes both sides. If the other side is already reconciled, the app preserves that posting and removes only the open side.

You can correct the date, payee, description, reference and category of reconciled entries. Their amounts and linked accounts stay fixed. Changing a date can alter historical running balances. A move past the reconciliation date requires confirmation that the entry should stay reconciled.

Use **All**, **Unreconciled** or **Reconciled** above the register. Combine status with dates, category, transaction type or search. **Clear filters** restores the full register. Running balances include all account entries, even when some rows are hidden.

### Import an OFX statement

1. Open the receiving account and choose **Import OFX**. Select a local bank or credit card file. For a file containing multiple statements, choose one at a time.
2. Check the account, currency, date range and any bank balance shown. Review possible matches against manually entered transactions or transfers. Matching links the bank entry to an existing transaction.
3. Review duplicates, skipped items and the resulting balance. Use the suggested opening balance only if the first statement is complete and covers the intended starting point.
4. Confirm the import and compare the register with the statement. Reconcile separately.

Bank and card statements are supported. Investment trade statements and OFX correction instructions require separate handling. Home Finances does not connect to your bank or initiate payments.

### Manage categories and payees

**Categories** is a flat list. Add a category, use the pencil to rename it or choose the bin to delete it. Imported names containing a slash remain single labels. Renaming updates the transactions, recurring payments and payee rules that use the category. Deleting preserves the transactions, changes them to **Uncategorised** and removes affected defaults. Uncategorised is permanent.

Use the **tag** next to a payee or click the category on its row. Choose the category and how broadly to apply it.

| Scope | Effect |
| --- | --- |
| This transaction only | Changes the selected line and leaves the default unchanged. |
| This transaction and future entries | Updates the selected line and sets the payee default. Existing recurring payments for this payee also update. |
| All existing and future entries | Applies the default across this instance, including earlier reconciled entries. |

Each payee has at most one default. Many payees can share a category. Matching ignores case and repeated spaces. New manual entries, OFX imports and recurring postings use the default. Select an assigned payee in **Categories** to change or clear its rule.

### Schedule recurring payments

Open **Recurring payments** and create a payment. Choose an account, next payment date, frequency, amount, payee, category and description. An end date is optional. Frequencies range from daily to yearly. Monthly schedules use the last available day in shorter months.

Due entries post when the instance opens and while it remains open. A past starting date can add several entries. Review the register before importing the same payments from your bank. Pause, edit or delete the schedule to change future postings. Deleting a schedule preserves transactions already posted.

### Reconcile a statement

1. Open the account and choose **Reconcile**. Enter the statement date and the bank's ending balance. Enter credit card debt as negative.
2. Check the starting balance. The first statement starts from the account opening balance. Subsequent statements start from the preceding reconciled balance.
3. Review outstanding items through the statement date, including that day. **Auto-reconcile** looks for a matching selection among eligible items. Compare the result to the actual statement. Untick any items still pending.
4. Later transactions appear in **After**. They stay unchecked unless you select them individually. Neither **Select all** nor **Auto-reconcile** adds them. Changing the date resets your selection. Editing the balance preserves it.
5. Finish when the difference is zero. Unchecked entries remain outstanding for next time. Manually included later entries appear in statement history and will not be counted again.

**If the balances differ**, check for omitted, duplicated or pending entries first. If the opening balance genuinely needs correction, review the displayed difference and resulting balance. Tick **Confirm opening balance adjustment**, then **Adjust and reconcile**. For the first statement this changes the account opening balance. For later statements the application records a separate adjustment at the start of the period so earlier statements retain their balances.

Use **History → Reopen latest** to undo a reconciliation and its adjustment. Reopen newer statements first. Imported Microsoft Money reconciliation history can be grouped into one statement per account. Back up before reopening that group.

### Government debentures

Choose **New bond** in a Government Debentures account. Record the bond name, purchase date, expiration date, annual rate, fixed income or variable period, amount and currency. When currencies differ, also enter the cost in the account currency. Each purchase adds its cost once. Avoid adding a second transfer for the same purchase.

Use the three dots to review or edit a bond. Imported purchase amounts are protected. Missing terms can be completed where the form permits. Values use historical cost. Market prices and interest payments are not posted automatically.

### Reports, printing and PDF export

Select **Statement** in an account or open **Reports**. Choose the report, account and dates, then **Apply**. Both dates are inclusive.

- **Account statement** shows the opening balance, transactions from oldest to newest, running balances and the ending balance. Earlier transactions determine the opening balance.
- **Category report** shows separate income and expenditure charts, category totals and payee subtotals, ordered by amount. Choose one account or all accounts in one currency. Linked transfers, investment purchases and reconciliation adjustments are excluded. Review transfers imported as separate bank entries.

Choose **Save PDF** to write a local A4 report or **Print** to use a printer. PDFs are unencrypted. Store them outside the repository.

### Backup and recovery

Home Finances writes an encrypted copy of all current instances to the data folder's **Backups** subfolder on normal exit. These copies accumulate. They depend on the original Windows profile and local key. Keep the whole data folder intact, including the key file. A forced shutdown can prevent an exit backup.

For portable recovery, open **Backup & restore**, enter and confirm a password of at least ten characters, and save a separate **.homefinances** file for each important instance. Keep it on a private drive and keep the password separately. A forgotten password cannot be recovered. Test a restore before replacing a PC or moving a Windows profile.

To restore, choose **Restore**, give the copy a unique name, enter the backup password and select the file. Existing instances remain separate. To recover from a normal exit, select **View backups**, choose the date and instance, then give the restored copy a new name.

Use **Data location** to switch to an existing data folder or copy the current data to an empty local destination. After copying, check which location is active. The original folder remains on disk.

### Import a Microsoft Money backup

Choose **Import Money backup** during setup or from the sidebar. Give the new instance a unique name and choose the original local `.mbf`. After import, compare balances, holdings and unreconciled items with the original statements. **Money archive** keeps the original tables for reference. Edits to the register leave that archive unchanged.

The reader handles compatible single-volume MSISAM backups up to 128 MB with uncompressed or MSZIP blocks. It is intended for files without password protection and GBP, EUR or USD accounts. Some versions, split transactions, scheduled templates and investment activity beyond purchase lots may prevent conversion.

If reading fails, keep the original file. A reader error alone does not establish that the backup has a password. Check that the **entire application** was extracted locally, including `resources/reader`. If you have a converted `.homefinances` file, use **Restore** instead. When reporting problems, share the error code and application version. Keep financial files and passwords private.

### Keyboard shortcuts

| Shortcut | Action in an account |
| --- | --- |
| Ctrl + N | New transaction |
| Ctrl + F | Search |
| Ctrl + I | Import OFX |
| Ctrl + R | Reconcile |
| Esc | Close a dialogue |

## Build from source

Use a 64-bit Windows machine with **Node.js 24 LTS**, **npm**, **JDK 21** with its compiler module, and **curl** on PATH. Run the following commands from the directory containing `package.json`. The initial install and build use the public npm registry, GitHub Releases and Maven Central. No bank connection or financial file is required.

```powershell
npm ci
npm test
npm run build:win
```

The portable application appears in `dist/Home Finances/`. Run `Home Finances.exe` from that folder. Distribute the entire folder together. Move a previous build aside before rebuilding. The script checks SHA-256 digests for the Windows runtime, Java runtime and reader libraries. Verified downloads are cached in `.cache/`.

The source build produces an **unsigned** executable. No signing certificate or private key is included. Windows may display a publisher warning. Verify the build and its source before use.

### Development

```powershell
npm ci
npm run setup:reader
npm start
```

The reader setup compiles the Java source and prepares local dependencies. You can skip it for work that does not involve Microsoft Money import. Move an existing generated `reader/jre` folder aside before reinstalling the Windows reader. The development app can discover the same Windows data location as an installed copy. Use a separate Windows profile for isolated development.

`npm test` checks empty-ledger behaviour, input validation, reconciliation with no entries, import rejection and encrypted backup integrity. The tests require no bank files or saved accounts.

| Path | Purpose |
| --- | --- |
| `app/main.cjs`, `app/preload.cjs` | Electron window, native dialogs, PDF export and renderer bridge |
| `app/storage.cjs` | Local encryption, revisions and backups |
| `app/ui/` | Interface, assets, transaction logic and OFX parser |
| `app/migration.cjs`, `app/money-reader.cjs` | Money backup extraction, conversion and checks |
| `reader/` | Java reader source and third-party notices |
| `scripts/` | Reader compilation and Windows packaging |
| `tests/` | Data-free checks |

## Repository privacy

Keep ledgers, backups, statements, reports, account details and signing keys outside this directory. The build uses an explicit file list. The included `.gitignore` excludes typical local data, credentials, exports, generated dependencies and release files. Ignore rules cannot protect files that were already committed or deliberately force-added. Review the staged files before every push.

```powershell
git status --short
git diff --cached --name-only
```

For a new GitHub repository, extract the source ZIP first and put the contents of `home-finances/` at the repository root. Include the dotfiles so that Git applies the privacy exclusions. GitHub displays this file as the project homepage.

## Third-party notices

See [Inter](app/ui/Inter-LICENSE.txt), [Lucide](app/ui/Lucide-LICENSE.txt) and the [reader dependency notices](reader/NOTICE.txt). The Windows build retains the Electron and Chromium notices and the bundled Java runtime licences.
