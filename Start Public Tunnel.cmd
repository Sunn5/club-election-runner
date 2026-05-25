@echo off
setlocal

echo Starting public tunnel for http://127.0.0.1:8787
echo.
echo Copy the HTTPS URL shown by the tunnel, then paste it into:
echo   Connection ^> Public voting URL
echo.
echo Keep this window open while the election is running.
echo.

ssh -o StrictHostKeyChecking=accept-new -R 80:127.0.0.1:8787 nokey@localhost.run

echo.
echo Tunnel closed.
pause
