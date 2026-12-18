
set -e
if [ -n "$(git status --porcelain)" ]; then
  git add .
  git commit -m "Update FoodResQ 2.0"
  git push origin main
  echo "Pushed to GitHub. Vercel is deploying..."
fi
open "https://food-res-q-2-0.vercel.app"
