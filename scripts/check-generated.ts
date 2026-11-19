const gitStatus = Bun.spawnSync([
  "git",
  "status",
  "--porcelain",
  "--untracked-files=all",
  "--",
  "contracts/openapi.json",
  "apps/web/src/api/generated",
]);

if (!gitStatus.success) {
  console.error(gitStatus.stderr.toString());
  process.exit(gitStatus.exitCode || 1);
}

const changes = gitStatus.stdout.toString().trimEnd();
if (changes) {
  console.error(
    "Generated API files are out of date. Run bun run generate:api and commit the results.",
  );
  console.error(changes);
  process.exit(1);
}
