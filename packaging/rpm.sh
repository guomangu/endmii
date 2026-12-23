#!/usr/bin/env bash
# Assemble le contenu précompilé de STAGE/usr sans modifier ses exécutables.
set -euo pipefail
export LC_ALL=C TZ=UTC
[[ $# == 3 && $1 == /* && $2 == /* && -d $1/usr && ! -L $1/usr && -d $2 &&
   $3 =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && ${SOURCE_DATE_EPOCH:-} =~ ^[0-9]+$ ]] ||
  { echo 'Usage : SOURCE_DATE_EPOCH=… bash packaging/rpm.sh STAGE OUT VERSION' >&2; exit 2; }
export GUUU_STAGE="$1"
version=$3
top=$(mktemp -d -- "$2/.rpm.XXXXXXXX")
trap 'rm -rf -- "$top"' EXIT
export TMPDIR="$top/tmp" HOME="$top/home"
mkdir -p "$TMPDIR" "$HOME" "$top"/{BUILD,BUILDROOT,RPMS,SOURCES,SPECS,SRPMS}
deps=1
check='%{nil}'
if [[ -x ${RPM_CONFIGDIR:-/usr/lib/rpm}/check-buildroot ]]; then
  check='%{_rpmconfigdir}/check-buildroot'
fi
for generator in elfdeps rpmdeps; do
  [[ -x ${RPM_CONFIGDIR:-/usr/lib/rpm}/$generator ]] || deps=0
done
cat >"$top/SPECS/guuu.spec" <<'SPEC'
Name: guuu
Version: %{guuu_version}
Release: 58.fc44
Summary: GUUU encrypted desktop storage
License: LicenseRef-Endmii-1.0
ExclusiveArch: x86_64
%if ! %{guuu_deps}
AutoReqProv: no
%endif
Suggests: nodejs >= 22
Requires: gtk3, webkit2gtk4.1, zenity, python3, poppler-utils
Requires: python3dist(pychromecast) >= 13.1
Requires: /usr/bin/ffmpeg, /usr/bin/ffprobe, /usr/bin/prlimit, /usr/bin/secret-tool
Requires: gnome-keyring, dbus, ca-certificates, gstreamer1-plugins-base, gstreamer1-plugins-good
Requires: gstreamer1-plugins-bad-free

%description
GUUU desktop application and command-line tools for encrypted storage.
See /usr/share/doc/guuu/LICENSE and THIRD_PARTY_NOTICES.md for licensing terms.

%install
mkdir -p "%{buildroot}/usr"
cp -a -- "$GUUU_STAGE/usr/." "%{buildroot}/usr/"

%files
%defattr(-,root,root,-)
/usr/bin/guuu
/usr/bin/guuu-desktop
/usr/share/applications/guuu.desktop
/usr/share/icons/hicolor/256x256/apps/guuu.png
%license /usr/share/doc/guuu
SPEC
rpmbuild -bb --target x86_64 \
  --define "_rpmconfigdir ${RPM_CONFIGDIR:-/usr/lib/rpm}" --define "__arch_install_post $check" \
  --define "guuu_deps $deps" --define "_topdir $top" --define "_tmppath $TMPDIR" \
  --define "guuu_version $version" --define '__os_install_post %{nil}' \
  --define '_build_id_links none' --define '_buildhost localhost' \
  --define 'use_source_date_epoch_as_buildtime 1' \
  --define 'build_mtime_policy clamp_to_source_date_epoch' \
  --define '_rpmfilename %{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}.rpm' \
  "$top/SPECS/guuu.spec"
name="guuu-$version-58.fc44.x86_64.rpm"
mv -f -- "$top/RPMS/$name" "$2/$name"
