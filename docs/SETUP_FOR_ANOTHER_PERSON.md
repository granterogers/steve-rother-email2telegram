# Set up the newsletter helper in your own Google account

This takes about 30 minutes. You will use your own Google account, your own Gemini key and your own
Telegram bot. Nothing from the original owner's account is needed, and nothing you do affects it.

You need:
- A Google account that receives the newsletter by email.
- The newsletter arriving in that account's Inbox.
- A Telegram account, and a Telegram group where posts should appear.
- Optional: a Substack publication, if you want to copy posts there.

## Quickest way (the owner shares the project)

The owner shares the Apps Script project with the other person's Google account. They make their own copy.

**The owner does:**
1. Open the project at https://script.google.com and press **Share** (top right).
2. Add the other person's Google email address and set the role to **Viewer**. Do not choose Editor; an Editor could change the code.
3. Send them this guide.

**The other person does:**
1. Open the shared project from the email invitation, or from **My Drive** after it has been shared with them.
2. Choose **File → Make a copy**, and give it a name such as **Newsletter helper**.
3. In their copy, go to **Deploy → New deployment**, choose **Web app**, set **Execute as** to **Me** and **Who has access** to **Only myself**, then press **Deploy** and **Allow**.
4. Open the Web app URL. Continue from **Step 3** below (their own Gemini key), **Step 4** (their own Telegram bot and group), **Step 6** (connecting keys and groups) and **Step 7** (scanning their Inbox).

Their copy starts empty. The owner's keys, bot and group are not copied, and nothing is shared except the code.

Their Google account must receive the newsletter. A copy cannot find emails that have not reached their Inbox.

If making a copy is refused, use the step-by-step method below instead.

---

## Step-by-step method (copy the files from GitHub)

## Step 1: Get the code

1. Open https://github.com/granterogers/steve-rother-email2telegram in your browser.
2. Keep this page open. You will copy three files from it.

## Step 2: Create your own script project

1. Go to https://script.google.com and press **New project**.
2. Click the title **Untitled project** at the top and rename it, for example **Newsletter helper**.
3. Delete the placeholder code in the file called **Code.gs**.
4. From the GitHub page, open **Code.gs**, press the copy button, and paste it into your **Code.gs**.
5. Press **+** next to **Files**, choose **HTML**, and name it **Index** (no extension).
6. From the GitHub page, open **Index.html**, copy everything, and paste it into the **Index** file, replacing the placeholder.
7. Open **Project Settings** (the gear icon), tick **Show "appsscript.json" manifest file in editor**, then go back to the editor. Open **appsscript.json** and paste the contents from GitHub.
8. Press the save icon.

## Step 3: Get a Gemini key (the AI that writes the post)

1. Go to https://aistudio.google.com/apikey and sign in with the same Google account.
2. Press **Create API key**, then copy it. Keep it private.

## Step 4: Create your Telegram bot and group

1. In Telegram, search for **@BotFather** and send `/newbot`.
2. Give the bot a name and a username that ends in `bot`. BotFather replies with a **token**. Copy it. Keep it private.
3. Create a Telegram group, or open an existing one. Press the group's name, choose **Add members**, and add your bot.
4. In the group, send `/start@<your bot's username>`. If the group has topics, send it inside each topic too.

The bot does **not** need to be an administrator to post to a group.

## Step 5: Put the code online for your Google account

1. In Apps Script, press **Deploy**, then **New deployment**.
2. Choose **Web app**. Set **Execute as** to **Me**, and **Who has access** to **Only myself**.
3. Press **Deploy**. Google asks you to authorise the app. Choose your account and press **Allow**.
4. Copy the **Web app URL**. Open it in your browser. This is your dashboard.

## Step 6: Connect your keys and group

1. In the dashboard, open **Keys and groups**.
2. Paste the Gemini key and the Telegram bot token, then press **Save keys securely**.
3. Press **Refresh my groups**. Your group appears in the list. Choose it, then press **Save connections**.
4. Go back to the **Set-up checklist** at the top. The first three items should show **Done**.

## Step 7: Make a first preview

1. Open **1 · Make a preview**. Press **Scan my Inbox**. The first time, Google asks you to allow Gmail access. Press **Allow**.
2. Tick a newsletter and press **Create preview**.
3. Check the preview. Then choose **Send preview to test group** to post it to your test group.

## If the newsletter is not found

- Open **Advanced**, and check **Newsletter sender** is the address the newsletter comes from.
- Open **Keys and groups**, and press **Show the links found in the newest newsletter** for a clear report.

## Keep these private

- Your Gemini key and Telegram bot token.
- The Web app URL. Anyone with it can open your dashboard only if they sign in as you, but do not post it publicly.

## Turning on automatic posting

Automatic posting is off. It should only be turned on after a test post looks right, and it needs a
separate decision. Do not turn it on until you are happy with several previews.
