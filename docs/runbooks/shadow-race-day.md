# Shadow timing race-day runbook

Status: Planned. Exercise this checklist on the production console with synthetic data before the Omnium rehearsal.

Club timing staff use the app to record and compare a private set of results. OnTheDay supplies the official results. The chief judge handles race decisions and questions about official results. Use the [rehearsal scenario](../testing/test-plan.md#automated-timing-rehearsal) to check the console before trying these steps in the field.

## Before the first selected wave

1. Confirm the selected wave, categories, finish window, and who will start, time and judge the wave. Check the event day before checking bibs.
2. Charge the timing phone and the replacement phone. Bring a battery pack. Open the timing app from the home screen and sign in while connected.
3. Join the wave online on the primary phone. Check that the console reports enough storage, records the phone’s clock offset, and shows the correct wave.
4. On the starter’s phone, sign in with an account assigned as starter for the event. Open **Start a wave**, select the wave and tap **Record gun time** at the start. Keep the page open until it confirms the save. The finish timer can keep the wave open while the saved start comes through. If the save cannot be confirmed, retry from that page or report the time by radio for the official to enter on **Wave review**.
5. If storing crossings fails or nobody can confirm the actual start, record the issue in the rehearsal notes. Continue the official timing workflow.

## During the finish

| Situation | What to do |
|---|---|
| The connection drops | Keep recording on the same phone. Watch for confirmation that each crossing is saved on the device. The queue syncs after the connection returns. |
| A bib is unclear | Use Mark to record the wheel. When the evidence is available, use **Correct a measured bib** under **Fix something** on **Wave review**. |
| A crossing was recorded by mistake | An official can remove it under **Fix something** on **Wave review** and record the reason. |
| A finish crossing was missed | Use the evidence to insert it in order. Mark its time unmeasured if the evidence only establishes order. |
| The primary phone must be replaced | Join the wave online with the replacement phone and verify it is active before using it. Keep the old phone and its queue available for sync. |
| The device cannot save another crossing | Stop using that device to capture crossings. Keep any existing queue and note the affected interval for the comparison. |

## Before leaving the finish

1. End the wave on each timing phone. A clean wave is approved automatically once every phone reports; otherwise the phone says what an official needs to check. Keep each device available until it reports that all its crossings are synced. Record the phone’s count on paper if it cannot report. Each phone’s count covers its own crossings.
2. On **Wave review**, open **More checks**, then **Record a paper finish count**, and enter the phone’s count if it could not report. Check for outstanding fixes and missing device counts. A missing or mismatched count makes the comparison unverified. Keep the affected phone and investigate the difference.
3. Under **Fix something**, enter any rider rulings with their source, such as DNS, DQ or pulled. Riders with no finish and no ruling show as DNF and are recorded that way when the wave is approved. For a criterium, approving also confirms the laps as shown.
4. Confirm the start time, check the results on **Wave review** and press **Approve results** to freeze the shadow results. Then enter or import the official results and run the comparison. Keep real results files out of the repository.
5. Record the verdict and any explained differences under the [comparison criteria](../designs/club-mvp-shadow-mode.md#success-criteria). Keep the shadow comparison private.

At rehearsal, exercise a lost connection, a missed wheel, and a phone replacement. Record the tested build, device counts, any recovery steps, and what still needs another run.
