# LDR light sensor

## Digital output and polarity
The comparator output is read on GPIO39 and inverted by the firmware before it is sent. On many modules the output goes low in bright light, which then appears as 1. This is not guaranteed: cover the sensor by hand, see which value appears and write it down. Until then do not say that 1 means bright.
Source: nexus/firmware/nexus_motor_node/nexus_motor_node.ino and predictive_maintenance/HARDWARE_CHECKLIST.md

## Setting the threshold
Turn the blue trimmer until the output LED just switches at the light level that matters. The digital value only says above or below this level; it is not a light level. If someone moves the trimmer, all earlier readings lose their meaning.
Source: General engineering practice

## Output flickers between 0 and 1
When the light is close to the threshold the comparator switches back and forth. Lamps on mains power also flicker at twice the mains frequency. Move the threshold away from the normal light level or shade the sensor.
Source: General engineering practice

## Output never changes
A constant value is normal when the light is steady. To test, cover the sensor and shine a lamp on it. If the module LED follows but the reading does not, check the DO wire. If the LED does not follow, turn the trimmer, then check the supply.
Source: General engineering practice

## Supply and pull-up
Supply the module from 3.3 V. The comparator output is an open collector and needs a pull-up resistor on the module; GPIO39 has none inside the ESP32. With a 5 V supply the pull-up would put 5 V on the pin and can damage it.
Source: Espressif ESP32 datasheet, https://www.espressif.com/sites/default/files/documentation/esp32_datasheet_en.pdf, and general engineering practice

## Analog output
The analog output is disabled in the firmware (USE_LDR_ADC is 0) and GPIO35 is a placeholder. Use an ADC1 pin: GPIO32, 33, 34, 35, 36 or 39. Even when enabled it gives relative counts, not lux, and whether brighter means higher depends on the module.
Source: nexus/firmware/nexus_motor_node/nexus_motor_node.ino and predictive_maintenance/config.py

## Use in diagnosis
Light describes the surroundings. It can show that a cover was opened or that a lamp was switched on, but it is not evidence of a motor fault.
Source: predictive_maintenance/config.py

## Disposal
The photoresistor contains cadmium sulphide. Do not break or burn it, and dispose of it as electronic waste.
Source: General safety practice
