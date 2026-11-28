const primes = []; //primes array here ;
const password = 1;
const foundHighestFactors = [];

const multiplyUntilFalse = (value, multiplier) => {
  if (!check(value)) {
    return value;
  }

  return multiplyUntilFalse(value * multiplier, multiplier);
};

primes.forEach((prime) => {});
