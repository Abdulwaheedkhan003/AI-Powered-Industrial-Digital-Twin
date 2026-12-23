# Stator windings and core

## Function
The stator is the part of the motor that does not turn. In an induction motor it is built from thin steel stampings with slots that hold the three-phase windings. Current in these windings makes a rotating magnetic field, and that field induces current in the rotor and turns it. In a small direct-current motor the stationary field usually comes from permanent magnets instead, and the main winding is on the rotor. Check the nameplate to see which type of motor is fitted before applying advice about windings.
Source: PNNL O&M Best Practices Guide Release 3.0, https://www.pnnl.gov/main/publications/external/technical_reports/PNNL-19634.pdf

## Failure modes
Stator failure usually means failed winding insulation: a short between turns, between phases or to earth. Heat from overload is a main cause, and low supply voltage or poor heat removal adds to it. Moisture and contaminated oil weaken the insulation, and dirt rubs it as the windings move slightly in service. Motors fed by frequency converters also see fast voltage pulses. With a long motor cable the voltage peak at the terminals can exceed twice the normal value and damage the first turns of the winding.
Source: US DOE Improving Motor and Drive System Performance sourcebook, https://www.osti.gov/servlets/purl/1218536

## Symptoms and readings
Stator insulation damage is not directly visible in temperature, vibration, current and speed. What the system can show are the conditions that cause it. Overload raises current and temperature while speed drops. Dirt on the motor or poor ventilation raises temperature alone. Low supply voltage makes the motor draw more current for the same power, which looks like overload. A failing bearing can also add heat. The system does not show the phases separately, so an unbalanced or partly shorted winding needs an electrical test by a qualified person.
Source: US DOE Improving Motor and Drive System Performance sourcebook, https://www.osti.gov/servlets/purl/1218536

## Inspection
Isolate and lock out the supply and let the motor cool before inspecting the stator. From outside, check for dirt on the frame, blocked air openings, oil or water inside, and a burnt smell. A qualified person can measure insulation resistance from the winding to earth, typically with 500 or 1000 V applied. A low reading may be caused by moisture, so it is investigated and repeated before the winding is condemned. A trained thermographer can look for hot areas on the stator from a safe position while it runs.
Source: US DOE Improving Motor and Drive System Performance sourcebook, https://www.osti.gov/servlets/purl/1218536

## Maintenance
Isolate and lock out the supply before any work on the stator. Keep the motor clean and its cooling air free, because this protects the windings. If the winding is too damp, ABB's manual describes oven drying at 90 °C for 12 to 16 hours and then at 105 °C for 6 to 8 hours, with drain plugs removed; this is workshop work on ABB motors. Rewinding should be done only by a qualified repair shop. For small motors, compare the cost with a new motor first.
Source: ABB Low voltage motor manual 01-2009 Rev D, https://library.e.abb.com/public/e20ddd6a89ed4815821e8163f569bf63/Standard_LV_Motors_Manual_EN_01_2009%20Rev%20D.pdf

## Insulation life and temperature
Heat is the main long-term enemy of stator insulation. The US Department of Energy uses the rule that every 10 °C rise in operating temperature cuts insulation life by half. Its tip sheet names dirt, too high or too low voltage, voltage unbalance, harmonics, high ambient temperature, poor ventilation and overload as causes of overheating. The rule compares operating conditions and is not a prediction for this motor. The temperature shown by the system may also be taken at the frame, and the windings inside are normally hotter than that.
Source: US DOE Motor Systems Tip Sheet 3, https://www1.eere.energy.gov/manufacturing/tech_assistance/pdfs/extend_motor_operlife_motor_systemts3.pdf

## Voltage unbalance
Unequal voltages on a three-phase supply heat the stator quickly. The current unbalance can be 6 to 10 times as large as the voltage unbalance. The US Department of Energy recommends keeping unbalance at the motor terminals at or below 1 percent, and estimates about 8 °C extra for a motor with a 100 °C temperature rise at 2 percent unbalance. Vibration can increase as well. This system cannot see the separate phases, so a qualified person must measure them. The point does not apply to direct-current motors.
Source: US DOE Improving Motor and Drive System Performance sourcebook, https://www.osti.gov/servlets/purl/1218536

## Insulation resistance test
This stator test is only for a qualified person on an isolated and locked-out motor. For its low-voltage motors, ABB asks for more than 100 megohm, measured with 500 or 1000 V DC and corrected to 25 °C. The value halves for each 20 °C rise in ambient temperature, so the temperature must be written down with the reading. The frame must be earthed, and the winding is discharged to the frame immediately after each measurement to avoid electric shock. For other makes, use the limit in the maker's manual.
Source: ABB Low voltage motor manual 01-2009 Rev D, https://library.e.abb.com/public/e20ddd6a89ed4815821e8163f569bf63/Standard_LV_Motors_Manual_EN_01_2009%20Rev%20D.pdf
