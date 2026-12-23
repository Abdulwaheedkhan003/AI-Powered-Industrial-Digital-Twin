# MQ-5 gas sensor

## Heater and supply
The heater needs 5.0 ± 0.1 V. Its resistance is 26 ± 3 Ω at room temperature, and it uses up to 950 mW, about 0.19 A. Feed the module from a 5 V supply that can deliver this, never from the 3.3 V pin of the ESP32. The cap becomes warm in normal use.
Source: MQ-5 datasheet, https://www.winsen-sensor.com/d/files/manual/mq-5.pdf and https://cdn.sparkfun.com/assets/2/f/e/2/4/MQ-5.pdf

## Warm-up
The datasheet asks for at least 48 hours of preheating before rated accuracy applies. After a normal power-on the reading drifts for 20 minutes or more. Ignore changes during warm-up; do not take a baseline or raise an alarm from them.
Source: MQ-5 datasheet, https://www.winsen-sensor.com/d/files/manual/mq-5.pdf, and predictive_maintenance/HARDWARE_CHECKLIST.md

## Raw counts are not ppm
The value is the raw ADC reading (0 to 4095). Converting it to ppm needs the load resistor value, the resistance in clean air and the curve from the datasheet, all measured on this sensor. The project has none of these, so any ppm number would be invented.
Source: predictive_maintenance/config.py

## Gases and range
The sensor reacts to LPG, natural gas, methane and propane from 300 to 10000 ppm. It also reacts weakly to other vapours such as alcohol and cooking fumes, so a rise does not identify the gas. Temperature and humidity shift the reading; the datasheet curve is for 20 °C and 55 % relative humidity.
Source: MQ-5 datasheet, https://www.winsen-sensor.com/d/files/manual/mq-5.pdf

## Output voltage
The sensing element and the load resistor share the 5 V supply, so in strong gas the AO voltage can rise well above 3.3 V and overload GPIO36. Measure AO with a multimeter, or fit a divider before the pin.
Source: Computed from the module circuit; predictive_maintenance/HARDWARE_CHECKLIST.md

## Safety limits
This module is not a certified gas detector and must not protect people. It has no self-test, no supervision and no alarm relay. If you smell gas: do not operate switches or the motor, leave, ventilate if it is safe, and call the gas emergency number. Install a certified detector where gas is a real risk.
Source: General safety practice

## Reading rises
First ask whether the sensor is still warming up. Then look for solvents, cleaning spray, alcohol or cooking nearby. Then check the 5 V supply. If the reading rises in a room with gas equipment, treat it as real until a certified instrument shows otherwise.
Source: General safety practice

## Reading is constant or random
A constant reading near zero suggests no 5 V or an open heater: the cap stays cold. Random values suggest a loose AO wire, because GPIO36 has no pull resistor. Silicone vapour from sealants permanently poisons the element and makes it insensitive.
Source: MQ-5 datasheet, https://www.winsen-sensor.com/d/files/manual/mq-5.pdf, and general engineering practice
