FROM python:3.12-slim

# Install LibreOffice and required fonts for conversion
RUN apt-get update && apt-get install -y \
    libreoffice \
    fonts-liberation \
    fonts-dejavu \
    && rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /app

# Copy requirements and install dependencies.
# Build context is the repo root (Render default), so paths are converter/...
COPY converter/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application code (explicit files only — never copy converter/.env in)
COPY converter/main.py converter/ai_utils.py converter/key_manager.py converter/models.json ./

# Run Uvicorn. Render provides the PORT environment variable.
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-10000}"]
