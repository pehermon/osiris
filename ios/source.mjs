/** Writes the list SideStore reads to find the app and its updates: `node source.mjs owner/repo version size out.json`. */
import { writeFileSync } from 'node:fs';

const [repo, version, size, out] = process.argv.slice(2);
const at = `https://github.com/${repo}/releases/download/iphone`;
const version_ = { version, buildVersion: version.split('.').pop(), date: new Date().toISOString(), localizedDescription: process.env.NOTES ?? 'Built from the latest code.', downloadURL: `${at}/Osiris.ipa`, size: Number(size), minOSVersion: '18.0' };
writeFileSync(out, JSON.stringify({
  name: 'Osiris', identifier: 'com.osiris.phone.source', sourceURL: `${at}/source.json`, iconURL: `${at}/icon.png`, tintColor: '24395C', featuredApps: ['com.osiris.phone'],
  apps: [{
    name: 'Osiris', bundleIdentifier: 'com.osiris.phone', developerName: repo.split('/')[0], subtitle: 'The live world map, on your phone', category: 'utilities',
    localizedDescription: 'Aircraft, ships, satellites, hazards, conflicts, cameras and lookups on one dark map, read straight from public sources. Built from the open source project Osiris.',
    iconURL: `${at}/icon.png`, tintColor: '24395C', screenshots: [],
    appPermissions: { entitlements: [], privacy: { NSLocationWhenInUseUsageDescription: 'Shows where you are on the map and works out when satellites pass over you.' } },
    versions: [version_],
  }],
  news: [],
}, null, 2));
