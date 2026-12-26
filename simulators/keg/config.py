"""Edit these settings and restart KEG to apply them."""

DEVICE_ID: int = 1000000002
INGEST_URL: str = "ws://127.0.0.1:8000/api/v1/ws/ingest"
SAMPLE_INTERVAL_SECONDS: float = 0.05

# Both tanks use the same capacity and fill target.
CAPACITY_LITERS: float = 30.0
TARGET_LITERS: float = 10.0

# KEG assumes vented tanks and fixed fluid properties throughout the fill.
LOX_TANK_PRESSURE_BAR_ABS: float = 1.013
LOX_TEMPERATURE_C: float = -182.96
LOX_DENSITY_KG_PER_LITER: float = 1.1412

ETOH_TANK_PRESSURE_BAR_ABS: float = 1.013
ETOH_TEMPERATURE_C: float = 20.0
ETOH_DENSITY_KG_PER_LITER: float = 0.7893

# Each supply delivers 10 liters in 60 seconds of open time. KEG publishes flow in grams per second.
# Gauge pressure downstream of each valve drops to zero when it closes.
LOX_FLOW_KG_S: float = 0.1902
LOX_PRESSURE_BAR: float = 2.0

ETOH_FLOW_KG_S: float = 0.13155
ETOH_PRESSURE_BAR: float = 2.0

# Maximum sensor deviations. Set any limit to zero to disable that noise.
PRESSURE_NOISE_BAR: float = 0.08
TEMPERATURE_NOISE_C: float = 0.2
FLOW_NOISE_FRACTION: float = 0.01
FILL_NOISE_PCT: float = 0.08  # Percentage points.
NOISE_TIME_SECONDS: float = 0.8  # Larger values give slower fluctuations.
