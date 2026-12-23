# TF-Luna distance sensor

## Range and accuracy
The range is 0.2 to 8 m on a target that reflects 90 % of the light, and only 0.2 to 2.5 m on a dark target that reflects 10 %. Accuracy is ±6 cm up to 3 m and ±2 % from 3 to 8 m. The field of view is 2 degrees. Below 20 cm the value is not valid.
Source: Benewake TF-Luna datasheet, https://files.waveshare.com/upload/c/c3/SJ-GU-TF-Luna_A05_Datasheet.pdf

## What it can and cannot measure
It can show that an object is present, has moved by several centimetres or that a level has changed. It cannot measure vibration, shaft run-out or belt sag of a few millimetres: the step is 1 cm and the accuracy ±6 cm.
Source: predictive_maintenance/config.py and the Benewake TF-Luna datasheet

## Supply and interface
Supply is 3.7 to 5.2 V, on average up to 70 mA with peaks of 150 mA. Data lines use 3.3 V levels, so they connect directly to the ESP32. The sensor uses UART at 115200 baud when pin 5 is left unconnected; connecting pin 5 to ground selects I2C, and the firmware then receives nothing.
Source: Benewake TF-Luna datasheet, https://files.waveshare.com/upload/c/c3/SJ-GU-TF-Luna_A05_Datasheet.pdf, and the project firmware

## Rejected readings
The firmware drops a reading when the signal strength is below 100 or equal to 65535. Weak signal means a dark, distant, slanted or transparent target, or dirty lenses. The value 65535 means the receiver is saturated, for example by a mirror or a very near shiny surface. In both cases the distance field is left out.
Source: nexus/firmware/nexus_motor_node/nexus_motor_node.ino

## Disabled in firmware
USE_LIDAR is 0 and GPIO16 and GPIO17 are placeholders. Wire the sensor TX to the ESP32 RX pin and the sensor RX to the ESP32 TX pin, confirm the pins, set USE_LIDAR to 1 and upload.
Source: nexus/firmware/nexus_motor_node/nexus_motor_node.ino

## No distance
Check in this order: enabled in the firmware; TX and RX crossed correctly; 5 V present; pin 5 unconnected; target between 0.2 and 8 m; lenses clean. Clean the lenses with a dry microfibre cloth, without solvent.
Source: General engineering practice

## Sunlight and environment
The sensor is rated for up to 70 klux of ambient light and −10 to +60 °C. Direct sunlight, fog, dust and steam reduce the range. Two units facing each other can disturb each other.
Source: Benewake TF-Luna datasheet, https://files.waveshare.com/upload/c/c3/SJ-GU-TF-Luna_A05_Datasheet.pdf, and general engineering practice

## Laser safety
The emitter is an 850 nm laser in class 1, which is safe in normal use. The light is invisible. Do not look into it through a magnifier or lens, and do not open the housing while it has power.
Source: Benewake TF-Luna datasheet, https://files.waveshare.com/upload/c/c3/SJ-GU-TF-Luna_A05_Datasheet.pdf, and general safety practice

## Check against a ruler
Compare the reading with a ruler at 30 cm, 1 m and 2 m with a flat white target. Write down the differences. This has not been done for this node.
Source: predictive_maintenance/HARDWARE_CHECKLIST.md
