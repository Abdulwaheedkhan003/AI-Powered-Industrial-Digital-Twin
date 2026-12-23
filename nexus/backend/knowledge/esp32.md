# ESP32 controller

## Logic level and supply limits
The ESP32 runs on 3.3 V. The absolute maximum supply is 3.6 V and an input may not rise more than 0.3 V above the supply. Pins are not 5 V tolerant. A 5 V sensor output connected straight to a GPIO can damage the chip slowly or at once. Use a resistor divider or level shifter, and measure the module output with a multimeter before connecting it.
Source: Espressif ESP32 datasheet, https://www.espressif.com/sites/default/files/documentation/esp32_datasheet_en.pdf

## ADC accuracy and input range
The ADC has 12 bits (0 to 4095). With 11 dB attenuation, readings are most accurate between about 150 mV and 2450 mV; above that the curve flattens and errors grow. The firmware uses analogReadMilliVolts for the current sensor, which applies the factory calibration, and plain analogRead for the gas sensor. Only ADC1 pins (GPIO32 to 39) keep working when Wi-Fi is on, because the radio uses ADC2.
Source: ESP-IDF ADC documentation, https://docs.espressif.com/projects/esp-idf/en/v4.3/esp32/api-reference/peripherals/adc.html

## Input-only pins
GPIO34 to GPIO39 can only be inputs and have no internal pull-up or pull-down resistor. The current sensor (GPIO34), gas sensor (GPIO36) and light sensor (GPIO39) use such pins. A disconnected wire leaves the pin floating, and it then shows random or slowly wandering values instead of zero.
Source: Espressif ESP32 datasheet, https://www.espressif.com/sites/default/files/documentation/esp32_datasheet_en.pdf

## Firmware behaviour
Firmware 3.0.0 sends one telemetry line every 2 seconds at 115200 baud. Every third line is followed by a burst of 256 acceleration samples at 500 Hz. A field is left out when its sensor read failed; nothing is replaced by zero. Each line has a sequence number so the PC can count lost lines. The source file states that it was written without the hardware. It compiles for an ESP32 Dev Module but has not been flashed or tested on a board.
Source: nexus/firmware/nexus_motor_node/nexus_motor_node.ino

## Optional sensors are switched off
The buzzer, Hall speed sensor, analog light output and TF-Luna are disabled in the firmware (USE_BUZZER, USE_HALL_RPM, USE_LDR_ADC and USE_LIDAR are 0). Their pin numbers are placeholders. To use one: find the real pin, change the define, set USE_... to 1, upload, and check the STATUS line reports it as 1.
Source: nexus/firmware/nexus_motor_node/nexus_motor_node.ino

## No data or lost connection
If no lines arrive: check the USB cable carries data and not only power; close the Arduino Serial Monitor, because only one program can hold the port; check the port name and 115200 baud; press EN once and look for the STATUS line. If the link drops when the motor starts, suspect supply dips or interference: use a separate motor supply with a common ground and keep motor wires away from sensor wires.
Source: Project operations notes and general engineering practice

## Rejected lines and missed sequence numbers
A few rejected lines right after a reset are normal: the boot loader prints text the PC cannot parse. A steady stream of rejected lines points to a wrong baud rate, a damaged cable or electrical noise. Missed sequence numbers mean lines were sent but never received. A sequence that starts again at 1 means the board was reset, and the current sensor was zeroed again at that moment.
Source: nexus/backend/device.py and nexus/firmware/nexus_motor_node/nexus_motor_node.ino

## Resets and brown-out
Opening the serial port can reset the board. Unwanted resets while running usually come from a supply that dips below the brown-out level: thin USB cables, too many modules on the 3.3 V regulator, or a motor sharing the supply. The MQ-5 heater alone needs about 0.19 A at 5 V and must never be fed from the 3.3 V pin.
Source: General engineering practice; heater current computed from the MQ-5 datasheet

## Boot mode pins
GPIO0 and GPIO2 are read at reset to choose the boot mode. A module that pulls one of them the wrong way can stop the board from starting or from accepting an upload. No sensor of this node uses them.
Source: Espressif ESP32 datasheet, https://www.espressif.com/sites/default/files/documentation/esp32_datasheet_en.pdf
