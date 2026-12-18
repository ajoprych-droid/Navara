# Navara Fuel Coach

Fuel economy coach for a Nissan Navara. Connects to an OBD2 Bluetooth reader (IOS-Vlink) from Chrome on Android, shows live dials that turn red, amber or green, and analyses each drive: where the fuel went, gear changes, warm-up, hills and the route.

Open it at: https://ajoprych-droid.github.io/Navara/

Drives are saved on the phone that recorded them.

## Checks

The analysis is tested against a real drive log and synthetic cases. From the repo folder:

    npm install --no-save jsdom@24
    node tests/check.mjs path/to/drive.csv

The checks cover fuel source choice, ignored junk columns (throttle that never moves, air-fuel readings out of range), GPS freezes and jumps, logging gaps, and route lines that must not cross a gap.
