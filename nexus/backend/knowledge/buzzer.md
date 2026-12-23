# Active buzzer

## Command and limits
The backend sends BUZZER_ALERT with a length of 50 to 2000 ms. The PC checks the limits and the firmware checks them again. The firmware switches the buzzer off by itself after that time even if the PC is gone, and it is off after every reset. The backend refuses a second alert within 3 seconds.
Source: nexus/firmware/nexus_motor_node/nexus_motor_node.ino, nexus/backend/device.py and nexus/backend/engine.py

## Disabled in firmware
USE_BUZZER is 0 and GPIO25 is a placeholder. In this state the node answers a buzzer command with "no buzzer configured in firmware". Wire the module, confirm the pin, set USE_BUZZER to 1 and upload.
Source: nexus/firmware/nexus_motor_node/nexus_motor_node.ino

## Active level
The firmware assumes that a HIGH pin turns the buzzer on. Many three-pin modules use a PNP transistor and are on when the pin is LOW. Such a module sounds continuously after start-up. If that happens, invert the two digitalWrite levels in the firmware or use a module that is active high.
Source: Project firmware and general engineering practice

## Active or passive buzzer
An active buzzer has its own oscillator and makes a tone when it gets a steady voltage. A passive buzzer only clicks. If the module clicks once per command, it is the passive type and needs a tone signal instead of on and off.
Source: General engineering practice

## No sound
Check whether the command was acknowledged. An ERR answer means the firmware refused it; read the reason. A timeout means the node did not answer: check the serial link. If it was acknowledged but silent, check supply, pin, active level, and whether a protective sticker still covers the sound hole.
Source: nexus/backend/engine.py and general engineering practice

## Drive current
Do not power a bare buzzer from the pin. Use a module with a driver transistor so the pin only supplies a few milliamperes of base current. For a coil-type buzzer without a module add a diode across it.
Source: General engineering practice

## Safety limits
The buzzer signals simulated demo events. Its alert does not mean that a physical machine has failed. It has no supervision and no backup supply, so it must not be used as a safety or evacuation alarm.
Source: nexus/backend/engine.py and general safety practice
