# Publishing UK Rail

The app is published here:

https://apps.repebble.com/6dc7f0bacd3e4e388b239c19

## Local publishing

Sign in once:

```sh
pebble login --status
pebble login
```

Publish a new release:

```sh
scripts/publish-release.sh 1.0.1 "Short release notes"
```

The script bumps `package.json`/`package-lock.json`, builds the emery-only PBW, and runs:

```sh
pebble publish \
  --pbw build/UKRailPin.pbw \
  --version 1.0.1 \
  --release-notes "Short release notes" \
  --is-published \
  --non-interactive \
  --no-gif-all-platforms
```

After publishing, commit the version bump and push a matching tag:

```sh
git add package.json package-lock.json
git commit -m "release: 1.0.1"
git tag v1.0.1
git push origin main v1.0.1
```

## GitHub Actions

`.github/workflows/publish.yml` publishes when a `v*` tag is pushed, or manually from the Actions tab.

The workflow uses GitHub Actions OIDC (`id-token: write`) for Appstore authentication. If your Appstore account does not accept OIDC for this repository, add a repository secret named `PEBBLE_FIREBASE_ID_TOKEN`; the workflow passes it to `pebble publish` automatically.

To publish from a tag:

```sh
git tag v1.0.1
git push origin v1.0.1
```

The workflow installs `pebble-tool`, installs Pebble SDK 4.44, sets the version from the tag or workflow input, builds, and publishes.

## Listing metadata

`pebble publish --pbw` uploads a release but does not replace existing screenshots or listing metadata. To update listing fields or icons:

```sh
pebble app-update \
  --app-id 6dc7f0bacd3e4e388b239c19 \
  --icon-small store/icons/icon-48.png \
  --icon-large store/icons/icon-144.png
```

Run `pebble app-update --app-id 6dc7f0bacd3e4e388b239c19` with no changes to print the current listing JSON.