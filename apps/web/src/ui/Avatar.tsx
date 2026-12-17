import type { PublicUser } from '@poligon/shared';
import { initials, userColor } from '../lib/format';

export function Avatar({
  user,
  size = 30,
}: {
  user: Pick<PublicUser, 'id' | 'displayName' | 'avatarUrl'>;
  size?: number;
}) {
  if (user.avatarUrl) {
    return (
      <img
        className="avatar"
        src={user.avatarUrl}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <span
      className="avatar"
      style={{ background: userColor(user.id), width: size, height: size }}
      aria-hidden="true"
    >
      {initials(user.displayName)}
    </span>
  );
}
