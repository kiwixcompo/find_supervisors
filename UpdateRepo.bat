@echo off
setlocal
cd /d "%~dp0"

set "REMOTE=https://github.com/kiwixcompo/find_supervisors.git"
if defined FS_REMOTE set "REMOTE=%FS_REMOTE%"
set "BRANCH=main"

echo Update FindSupervisors repository
echo.

where git >nul 2>nul
if errorlevel 1 (
  echo Git was not found. Install Git from https://git-scm.com and run this file again.
  pause
  exit /b 1
)

git config user.email >nul 2>nul
if errorlevel 1 (
  echo Git name and email are not set. Run these two commands, then run this file again:
  echo   git config --global user.name "Your Name"
  echo   git config --global user.email "you@example.com"
  pause
  exit /b 1
)

if not exist ".git" (
  echo Setting up the git repository in this folder...
  git init -b %BRANCH%
  if errorlevel 1 (
    echo Could not create the git repository.
    pause
    exit /b 1
  )
)

git remote get-url origin >nul 2>nul
if errorlevel 1 (
  git remote add origin "%REMOTE%"
) else (
  git remote set-url origin "%REMOTE%"
)
if errorlevel 1 (
  echo Could not set the remote address to %REMOTE%.
  pause
  exit /b 1
)

echo Looking for changed files...
git add -A
if errorlevel 1 (
  echo Could not prepare the changes.
  pause
  exit /b 1
)

git diff --cached --quiet
if errorlevel 1 (
  echo Saving a new commit...
  git commit -m "Update app %DATE% %TIME%"
  if errorlevel 1 (
    echo Could not save the changes as a commit.
    pause
    exit /b 1
  )
) else (
  echo No new local changes to save.
)

echo Checking the remote repository...
git ls-remote --exit-code --heads origin %BRANCH% >nul 2>nul
if not errorlevel 1 (
  git pull --rebase --autostash origin %BRANCH%
  if errorlevel 1 (
    echo.
    echo Could not combine the remote changes with your local changes.
    echo Run "git status" in this folder, fix the listed files, then run this file again.
    pause
    exit /b 1
  )
)

echo Sending changes to %REMOTE% ...
git push -u origin %BRANCH%
if errorlevel 1 (
  echo.
  echo Push failed. Sign in to GitHub when asked, and check that you can write to this repository.
  echo Git may open a sign-in window in your browser on the first push.
  pause
  exit /b 1
)

echo.
echo Finished. The repository is up to date.
pause
