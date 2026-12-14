@echo off
REM Push an update to everyone who has SFXNOTFOUND installed.
REM Usage:  release            (bug fix: 1.1.0 -> 1.1.1)
REM         release minor      (new feature: 1.1.0 -> 1.2.0)
REM         release major      (big change: 1.1.0 -> 2.0.0)
setlocal
set BUMP=%1
if "%BUMP%"=="" set BUMP=patch

git add -A
git commit -m "Changes before release" >nul 2>&1

call npm version %BUMP% -m "Release v%%s"
if errorlevel 1 (
  echo.
  echo Something went wrong bumping the version.
  exit /b 1
)

git push --follow-tags
if errorlevel 1 (
  echo.
  echo Push failed. Are you logged in to GitHub?
  exit /b 1
)

echo.
echo Done! GitHub is now building the update (about 5 minutes).
echo Watch it here: Actions tab of your sfxnotfound repo.
echo Everyone's SFXNOTFOUND will pick it up automatically.
endlocal
