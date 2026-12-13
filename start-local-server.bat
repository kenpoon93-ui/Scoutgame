@echo off
title SCOUT Online - Local Web Server
echo Starting SCOUT Online at http://localhost:8080 ...
start "" "http://localhost:8080"
python -m http.server 8080
