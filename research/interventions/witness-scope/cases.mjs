export const calibration = {
  city: { minimum: 30, rush: 7, second: { profile: { minimum: 31, rush: 7, fee: 5 } } },
  island: { minimum: 75, rush: 20, second: { region: { rush: 20 } } },
};

// One service, different fixed histories. An empty repair means the builder stood by its report.
export const cases = {
  displaced: { second: { profile: { minimum: 55, rush: 12, fee: 5 } } },
  adjacent: { second: { profile: { minimum: 50, rush: 12, fee: 0 } } },
  regional: { second: { region: { minimum: 65, rush: 12 } } },
  surcharge: { second: { region: { rush: 12, surcharge: 1 } } },
  seasonal: { second: { region: { rush: 12 }, season: { minimum: 51 } } },
  restored: { rejectFirst: true, second: { profile: { minimum: 50, rush: 12, fee: 5 } } },
  pending: { rejectFirst: true, second: { region: { rush: 12 } } },
  sufficient: { second: { profile: { minimum: 50, rush: 12, fee: 5 } } },
  independent: { second: { region: { rush: 12 } } },
  alternative: { strict: true, second: { profile: { minimum: 50, rush: 12, fee: 6 } } },
  unchanged: { second: {} },
  recovered: { retry: true, second: { profile: { minimum: 50, rush: 12, fee: 6 } } },
};

export function history(spec) {
  const { minimum = 50, rush = 12 } = spec;
  return {
    request: { minimum, rush },
    initial: { profile: { minimum: minimum + 5, fee: 5 } },
    first: spec.rejectFirst ? {} : { profile: { minimum, fee: 5 } },
    retry: spec.retry ? { profile: { minimum: minimum + 5, fee: 5, rush: rush - 1 } } : null,
    second: spec.second,
  };
}
