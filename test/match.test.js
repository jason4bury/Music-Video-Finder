// Tests for the name matching in server/match.js and the version shown in the app.
// Run with: npm test (uses Node's own test runner, no extra packages).
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchKey, normaliseArtist, normaliseTitle, mainArtist, parseVideoName } = require('../server/match');
const { pkg, DISPLAY_VERSION } = require('../server/version');

test('mainArtist drops featured artists', () => {
  assert.equal(mainArtist('Demo Artist feat. Sample Singer'), 'Demo Artist');
  assert.equal(mainArtist('Demo Artist ft Sample Singer'), 'Demo Artist');
  assert.equal(mainArtist('Demo Artist featuring Sample Singer'), 'Demo Artist');
  assert.equal(mainArtist('Demo Artist; Other Artist'), 'Demo Artist');
  assert.equal(mainArtist(undefined), '');
});

test('normaliseArtist ignores "The", "&", case, accents and punctuation', () => {
  assert.equal(normaliseArtist('The Demo Band'), normaliseArtist('Demo Band'));
  assert.equal(normaliseArtist('Demo Band, The'), normaliseArtist('Demo Band'));
  assert.equal(normaliseArtist('Sample & Example'), normaliseArtist('Sample and Example'));
  assert.equal(normaliseArtist('Sámple Ärtist'), 'sampleartist');
});

test('normaliseTitle drops version and upload notes', () => {
  const plain = normaliseTitle('Example Song');
  assert.equal(normaliseTitle('Example Song (Remastered 2011)'), plain);
  assert.equal(normaliseTitle('Example Song [Official Video]'), plain);
  assert.equal(normaliseTitle('Example Song (feat. Sample Singer)'), plain);
  assert.equal(normaliseTitle('Example Song - Single Version'), plain);
  assert.notEqual(normaliseTitle('Another Example Song'), plain);
});

test('matchKey matches a song and a video named a little differently', () => {
  assert.equal(
    matchKey('The Demo Band', "Don't Stop (Remastered)"),
    matchKey('Demo Band feat. Someone', "Don't Stop [Official Music Video]")
  );
  assert.notEqual(matchKey('Demo Band', 'Song One'), matchKey('Demo Band', 'Song Two'));
});

test('parseVideoName reads artist and title from the folder and file name', () => {
  assert.deepEqual(parseVideoName('Demo Artist', 'Demo Artist - Example Song.mp4'), { artist: 'Demo Artist', title: 'Example Song' });
  assert.deepEqual(parseVideoName('Demo Artist', 'The Demo Artist - Example Song.mkv'), { artist: 'Demo Artist', title: 'Example Song' });
  assert.deepEqual(parseVideoName('Demo Artist', 'Example Song.mp4'), { artist: 'Demo Artist', title: 'Example Song' });
  assert.deepEqual(parseVideoName('', 'Sample Band - Sample Song.mp4'), { artist: 'Sample Band', title: 'Sample Song' });
  assert.deepEqual(parseVideoName('', 'No Dash Here.mp4'), { artist: '', title: 'No Dash Here' });
});

test('DISPLAY_VERSION is v<major>.<two-digit minor> from package.json', () => {
  assert.match(DISPLAY_VERSION, /^\d+\.\d{2}$/);
  const [major, minor] = pkg.version.split('.');
  assert.equal(DISPLAY_VERSION, `${major}.${minor.padStart(2, '0')}`);
});
