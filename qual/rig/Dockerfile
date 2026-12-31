# The rig and the device library of the commit under test. run.py prepares the build folder.
FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim

ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=0 PYTHONUNBUFFERED=1 PATH="/praxis/qual/rig/.venv/bin:$PATH"

COPY device /praxis/device
COPY qual/rig/pyproject.toml qual/rig/uv.lock /praxis/qual/rig/
RUN cd /praxis/qual/rig && uv sync --locked

COPY qual /praxis/qual
WORKDIR /praxis/qual
CMD ["python", "-m", "rig"]
