# Rotor

## Function
The rotor is the turning part of the motor and drives the shaft. In a squirrel-cage induction motor it has thick conducting bars in slots, joined at both ends by short-circuiting rings. The stator field induces current in these bars, and the resulting force turns the rotor with no electrical connection to it. In a small direct-current motor the rotor is called the armature. It carries a winding and, unless the motor is brushless, a commutator that passes current in from the supply and needs periodic maintenance.
Source: PNNL O&M Best Practices Guide Release 3.0, https://www.pnnl.gov/main/publications/external/technical_reports/PNNL-19634.pdf

## Failure modes
Common rotor problems in a cage motor are broken or loose bars, cracks near the end rings, imbalance and contact with the stator. ABB's troubleshooting table links broken or loose rotor bars with a motor that does not come up to its normal speed, and a defective cage with slow acceleration or high current. It lists rotor imbalance, shifted balancing weights and an uneven air gap under vibration and noise. An uneven air gap can come from badly fitting end shields or bearings.
Source: ABB Low voltage motor manual 01-2009 Rev D, https://library.e.abb.com/public/e20ddd6a89ed4815821e8163f569bf63/Standard_LV_Motors_Manual_EN_01_2009%20Rev%20D.pdf

## Symptoms and readings
Rotor imbalance raises vibration while temperature, current and speed stay close to normal. A cage with broken bars may show slightly lower speed under load and unsteady current or vibration, but the changes are often too small to notice in slow, averaged readings. Overload also lowers speed, but with clearly higher current and temperature. Worn bearings raise vibration too, usually with slightly higher current and temperature. The system cannot confirm a rotor fault by itself, so treat it as one possible cause to be checked by a specialist.
Source: General engineering practice

## Inspection
Isolate and lock out the supply before turning or opening the rotor. Turn the shaft by hand and feel for rubbing, tight spots or end play. The US Department of Energy names motor circuit analysis on a de-energized motor as a way to check rotor and windings, and motor current signature analysis as a way to find rotor, air-gap and load faults while it runs. Vibration analysis can also show loose rotor bars. These tests need special instruments and trained people; the overall readings of this system are not enough.
Source: US DOE Improving Motor and Drive System Performance sourcebook, https://www.osti.gov/servlets/purl/1218536

## Maintenance
Isolate and lock out the supply before removing the rotor. A rotor out of balance is rebalanced by a workshop, using the same key method as the coupling: half key or full key. ABB notes that repairs to broken rotor bars are usually only temporary and that a new rotor may be needed. Keep the shaft end and bearing seats protected while the rotor is out, and never strike the shaft. If a small motor has a damaged rotor, replacing the whole motor is often the practical choice.
Source: ABB Low voltage motor manual 01-2009 Rev D, https://library.e.abb.com/public/e20ddd6a89ed4815821e8163f569bf63/Standard_LV_Motors_Manual_EN_01_2009%20Rev%20D.pdf

## Broken rotor bars
A broken bar raises the electrical resistance of a cage rotor, so the motor runs with more slip at the same load. Slip is the gap between field speed and rotor speed. In one study, slip in simulated 4 kW motors rose only from about 0.020 to about 0.022 with two adjacent broken bars, and in its laboratory test with one broken bar the measured slip hardly changed. A live speed reading is therefore a weak indicator. The clearer sign is a pulsation in torque and speed at twice the slip frequency, which needs special measurement.
Source: Spyropoulos et al. 2021, screening of rotor electrical faults in induction motors, https://eprints.whiterose.ac.uk/180076/1/TIA%20paper.pdf

## Telling imbalance from bearing wear
Rotor imbalance is a heavy spot that shakes the machine once per turn in the radial direction. In a frequency analysis it appears as a peak at running speed. Worn rolling bearings give peaks that are not whole multiples of running speed, because balls and cage turn at their own rates. This system has no live spectrum, so it relies on the other signals: vibration rising alone suggests imbalance, while vibration with slightly higher current and temperature suggests bearing wear. Imbalance also loads the bearings, so both can be present together.
Source: Fluke Demystifying Vibration Monitoring Part 4, https://www.fluke.com/en-ph/learn/blog/alignment/understanding-vibration-monitoring-common-faults-part-4
