/**
 * Handling constants modelled on community measurements of Rocket League
 * (published there in "unreal units", 1 uu = 1 cm), scaled up for these larger cars.
 */
export const WORLD_SCALE = 2.2; // between the arena ratio (1.25) and the car size ratio (3.5)
const uu = (value: number): number => (value / 100) * WORLD_SCALE;

export const TUNING = {
  gravity: uu(650),

  maxThrottleSpeed: uu(1410),
  maxCarSpeed: uu(2300),
  supersonicSpeed: uu(2200),
  throttleAccel: uu(1600), // at standstill, fading out toward maxThrottleSpeed
  airThrottleAccel: uu(66.7),
  brakeAccel: uu(3500),
  coastDecel: uu(525),
  boostAccel: uu(991.7),
  boostPerSecond: 33.3,

  jumpSpeed: uu(291.7),
  jumpHoldAccel: uu(1458),
  jumpHoldTime: 0.2,
  doubleJumpWindow: 1.25,
  dodgeSpeed: uu(500),
  dodgeTime: 0.65,

  maxAirSpin: 5.5,
  airPitchAccel: 12.46,
  airYawAccel: 9.11,
  airRollAccel: 38.34,
  airPitchDamping: 2.8,
  airYawDamping: 1.89,
  airRollDamping: 4.47,

  ballMaxSpeed: uu(6000),
  ballRestitution: 0.6,
  ballDrag: 0.0305,
  ballMaxSpin: 6,
  bounceFriction: 2,
  bounceSlipShare: 0.285, // how much of the sliding speed a bounce converts into spin
  bounceSpinRate: (0.0003 * 92.75 * 100) / WORLD_SCALE, // rad/s of spin per m/s of grip
  carToBallMassRatio: 6,
};

/** Turn rate (rad/s) from forward speed, following the measured turning curvature. */
export function turnRate(forwardSpeed: number): number {
  const speed = (Math.abs(forwardSpeed) / WORLD_SCALE) * 100;
  const table = [
    [0, 0.0069],
    [500, 0.00398],
    [1000, 0.00235],
    [1500, 0.001375],
    [1750, 0.0011],
    [2300, 0.00088],
  ];
  let curvature = table[table.length - 1][1];
  for (let i = 1; i < table.length; i++) {
    const [s1, c1] = table[i];
    if (speed <= s1) {
      const [s0, c0] = table[i - 1];
      curvature = c0 + ((c1 - c0) * (speed - s0)) / (s1 - s0);
      break;
    }
  }
  return curvature * speed;
}

/** Fraction of the closing speed added to the ball on a car hit (stronger on soft touches). */
export function hitImpulseScale(relativeSpeed: number): number {
  const speed = (relativeSpeed / WORLD_SCALE) * 100;
  if (speed <= 500) return 0.65;
  if (speed <= 2300) return 0.65 - ((speed - 500) / 1800) * 0.1;
  return Math.max(0.3, 0.55 - ((speed - 2300) / 2300) * 0.25);
}
