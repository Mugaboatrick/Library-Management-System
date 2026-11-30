# NADAMOO BUR3072 Scanner Setup

This checklist follows the NADAMOO BUR3072 *Imager Wireless Barcode Scanner User
Manual* (v:W1611) and the scanner settings already supported by the application.

The application has been optimized for the scanner; these steps cover the part
that can only be done on the physical unit. Do not change a setting until it has
been tested with a real printed library label.

## 1. Connection and upload mode

- Connect the scanner as a USB HID keyboard (USB cable or the 2.4 GHz receiver).
- Keep the scanner in its normal real-time keyboard-wedge mode. Do not use a
  batch/inventory/storage mode: the library needs each code delivered as it is
  read, not collected and uploaded later.
- Confirm a scan types into the focused field in the browser. If nothing
  appears, the scanner is not in HID keyboard mode or the field is not focused.

## 2. End-of-scan suffix

The application completes a scan immediately on **Enter** or **Tab**, whichever
the scanner sends, so either factory suffix works. It also supports a custom
single-character suffix and an idle fallback.

- Recommended: configure the scanner suffix to **CR / Enter**.
- Do not configure a multi-character suffix such as CRLF unless the application
  is set to ignore the extra character; a second terminator can be read as an
  empty scan.
- In the application, leave **End key** on `Enter` (or on `Tab` if that is what
  the scanner actually sends).

The idle fallback is 120 ms. It is only used when the scanner sends no
terminator at all; a terminator is always processed immediately.

## 3. Scanning mode

Use **Manual trigger** (the manual's default). It gives one code per trigger,
which matches the borrow/return and add-copy workflows and avoids the
auto-sensing delays.

If the library prefers presentation/auto-sensing mode:

- Set **Image Stable Time** to the shortest value that reads reliably
  (the manual offers 100 ms, 400 ms [default], 1000 ms, 2000 ms).
- Set **Reading Interval Time** and **Single Scan Duration** so consecutive
  labels are not merged or skipped.
- Test consecutive scans before using this mode at the desk.

These timing settings belong to auto-sensing/continuous modes; with manual
trigger they do not add a per-scan delay.

## 4. Symbologies

Enable only what the library actually prints or scans:

- **Code 128** — required for the library's copy-code labels.
- **QR Code** — required for QR labels and e-book codes.
- **EAN-13 / UPC / ISBN** — keep enabled if staff scan publisher ISBNs on book
  covers.
- Disable unused symbologies only after scanning every label type in use. A
  disabled symbology silently fails, which looks like a scanner fault.

## 5. 360° rotation

The manual states that forbidding 360° rotation can improve scanning speed.

- If every printed label is presented upright, test with rotation **forbidden**.
- If angled or upside-down labels are used at the desk, keep rotation
  **allowed**. Reliability wins over the small speed gain.

## 6. Real-label verification

### Copy-code label paper

The Code 128 copy-code label prints on **75mm × 50mm landscape** paper with no
page margin. The symbol itself is smaller than the paper: **62mm wide**
(including its built-in quiet zones) and about **16.6mm high**, with the copy
code printed directly below it at **8pt**. The book title is printed above the
symbol as a small 7pt text line; it is **not** encoded into the barcode, so the
scanned value remains the exact stored copy code. One label is printed per
sheet.

In the browser print dialog, select the 75mm × 50mm paper, set scaling to
**100% / Actual size**, and turn off **Fit to page**. Confirm the symbol is not
touching any edge before printing a full roll.

Record results for each label type before declaring the setup complete:

| Test | Label | Expected | Result |
|------|-------|----------|--------|
| Code 128, uppercase | `HHQR1YJRE5Z` | Opens the correct copy | |
| Code 128, numeric | existing numeric copy label | Opens the correct copy | |
| QR Code | printed QR copy/e-book label | Opens the correct copy/e-book | |
| Lowercase scan | `hhqr1yjre5z` | Resolves to the same stored copy | |
| Unknown code | `NOPE000000000` | Clear "not found", field keeps the value | |
| Duplicate add-copy scan | an existing barcode | Duplicate warning, scan not replaced | |
| Consecutive scans | three labels back-to-back | All three processed in order | |
| Normal typing | typing in a non-scanner field | Not treated as a scan | |

For timing, measure from the last character of the code to the result appearing
on screen. The backend lookup itself is one indexed query; any remaining delay
is the scanner's decode time, the network, or the browser.

## 7. Do not regenerate labels

Scanner settings never change stored barcode values. Existing labels must keep
scanning exactly as printed; the application does not rewrite `copy_code`,
`book_barcode`, ISBN, or e-book QR values during scanning.
