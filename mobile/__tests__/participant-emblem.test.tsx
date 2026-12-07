import { fireEvent, render, screen } from '@testing-library/react-native';
import { ParticipantEmblem } from '@/components/agenda/ParticipantEmblem';

const alpha = { participant_id: 'p-123', team_id: 't-456', name: 'Alpha' };
const logo = 'https://teams.example.test/alpha.png';
const avatar = 'https://players.example.test/a.jpg';

function pictures() {
  return screen.container.queryAll((n) => n.type === 'Image');
}

function frame() {
  return screen.container.queryAll(
    (n) => n.props.importantForAccessibility === 'no-hide-descendants',
  )[0];
}

it('displays the actual team logo and solo avatar at their requested sizes', async () => {
  const view = await render(
    <ParticipantEmblem
      participant={{ ...alpha, image_url: logo }}
      size="hero"
    />,
  );
  expect(pictures()[0]).toHaveProp('source', { uri: logo });
  expect(pictures()[0]).toHaveProp('resizeMode', 'contain');
  expect(frame()).toHaveStyle({ width: 52, height: 54 });
  await view.rerender(
    <ParticipantEmblem
      participant={{ ...alpha, team_id: null, image_url: avatar }}
    />,
  );
  expect(pictures()[0]).toHaveProp('source', { uri: avatar });
  expect(pictures()[0]).toHaveProp('resizeMode', 'cover');
  expect(frame()).toHaveStyle({ width: 23, height: 24 });
});

it.each([
  null,
  undefined,
  'file:///local.png',
  'data:image/png;base64,abc',
  'https://',
  'https://user:pass@images.example.test/p.png',
  'https://bad host/path',
])('keeps the deterministic crest for an unusable image %s', async (uri) => {
  await render(
    <ParticipantEmblem participant={{ ...alpha, image_url: uri }} />,
  );
  expect(pictures()).toHaveLength(0);
  expect(frame()).toHaveStyle({ backgroundColor: '#243512' });
});

it('preserves identity after an image fails and retries a changed URL', async () => {
  const view = await render(
    <ParticipantEmblem participant={{ ...alpha, image_url: logo }} />,
  );
  await fireEvent(pictures()[0], 'error');
  expect(pictures()).toHaveLength(0);
  await view.rerender(
    <ParticipantEmblem
      participant={{ ...alpha, name: 'Renamed' }}
      size="hero"
    />,
  );
  expect(frame()).toHaveStyle({ backgroundColor: '#243512' });
  await view.rerender(
    <ParticipantEmblem participant={{ ...alpha, image_url: avatar }} />,
  );
  expect(pictures()[0]).toHaveProp('source', { uri: avatar });
  expect(screen.queryByRole('image')).toBeNull();
});
