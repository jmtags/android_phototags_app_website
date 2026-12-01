#!/bin/sh
set -eu

phototagsApp='/Applications/Google Chrome.app'
if [ ! -d "$phototagsApp" ]; then
  phototagsApp="$HOME/Applications/Google Chrome.app"
fi
if [ ! -d "$phototagsApp" ]; then
  printf '%s\n' 'Google Chrome was not found. Install Chrome in Applications, then run this launcher again.'
  exit 1
fi

phototagsProfile="$HOME/Library/Application Support/PhotoTags/PrintBrowser"
printf '%s\n' \
  'PhotoTags uses a separate Chrome profile for printing.' \
  'Close ALL PhotoTags Print Browser windows before changing modes.' \
  'Your ordinary Chrome windows can stay open.' \
  '' \
  '[1] One-time printer setup - normal print dialog' \
  '[2] Start silent printing - automatically presses Print' \
  '[3] Exit' \
  ''
printf 'Choose 1, 2 or 3: '
IFS= read -r phototagsChoice || exit 0

case "$phototagsChoice" in
  1)
    printf '%s\n' \
      'Log in to PhotoTags. Open a gallery layout and click Print.' \
      'Select your PHYSICAL printer, paper size, orientation and copies.' \
      'Print one layout to save the settings. Do not choose Save as PDF.' \
      'Close all PhotoTags Print Browser windows, run this launcher again,' \
      'then choose 2 and turn Auto print ON in the gallery.'
    /usr/bin/open -n -a "$phototagsApp" --args \
      "--user-data-dir=$phototagsProfile" --no-first-run \
      --no-default-browser-check --new-window 'https://www.phototags.app/business'
    ;;
  2)
    printf '%s\n' \
      'Printing will use the printer and settings saved in the setup step.' \
      'Use this dedicated browser only for PhotoTags.' \
      'Keep its print window open and turn Auto print ON in the gallery.'
    /usr/bin/open -n -a "$phototagsApp" --args \
      "--user-data-dir=$phototagsProfile" --no-first-run \
      --no-default-browser-check --kiosk-printing --new-window 'https://www.phototags.app/business'
    ;;
  3) exit 0 ;;
  *) printf '%s\n' 'Invalid selection. Run the launcher again and choose 1, 2 or 3.'; exit 1 ;;
esac
