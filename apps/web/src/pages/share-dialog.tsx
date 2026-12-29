import { useEffect, useRef, useState } from 'react';
import { canConnectDirectly, type DirectLink } from '../net/direct.ts';
import { defaultRelay } from '../net/relay.ts';
import { isInvitation } from '../net/ticket.ts';
import { loadProfile, saveProfile } from '../session/profile.ts';
import type { BoardSession } from '../session/session.ts';
import type { Database } from '../store/database.ts';
import { CopyRow } from '../ui/copy-row.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { QrPicture } from '../ui/qr-picture.tsx';
import { useStatus } from '../ui/status.tsx';

const linkTo = (route: string) => `${location.origin}${location.pathname}#/${route}`;

export function ShareDialog({
  db,
  session,
  onClose,
}: {
  db: Database;
  session: BoardSession;
  onClose: () => void;
}) {
  const relay = defaultRelay();
  const { direct } = useStatus(session);
  const [isShared, setIsShared] = useState(session.status.relay !== null);

  const share = async () => {
    if (!relay) return;
    session.goOnline(relay);
    setIsShared(true);
    await db.updateBoard(session.id, { shared: true });
  };

  return (
    <Dialog title="Share this board" onClose={onClose}>
      <NameField session={session} />
      {relay && !isShared && (
        <>
          <p>
            This board is only on your device. Sharing it leaves an encrypted copy with the relay,
            which cannot read it. Anyone with the link can open and edit the board.
          </p>
          <button type="button" className="primary" onClick={share}>
            Start sharing
          </button>
        </>
      )}
      {relay && isShared && (
        <>
          <p>Anyone with this link can open and edit the board.</p>
          <CopyRow
            label="Link to this board"
            value={linkTo(`join/${session.id}`)}
            action="Copy link"
          />
          <QrPicture text={linkTo(`join/${session.id}`)} />
        </>
      )}
      {!relay && canConnectDirectly && <Invite session={session} />}
      {!relay && direct === 0 && (
        <p>
          Alone for now?{' '}
          <a href={linkTo(`b/${session.id}`)} target="_blank" rel="noreferrer">
            Open a second tab
          </a>{' '}
          and watch the two merge.
        </p>
      )}
    </Dialog>
  );
}

function NameField({ session }: { session: BoardSession }) {
  const [profile, setProfile] = useState(loadProfile);
  return (
    <label className="field">
      Your name, as others see it
      <input
        value={profile.name}
        maxLength={40}
        onChange={(event) => {
          const next = { ...profile, name: event.target.value };
          setProfile(next);
          saveProfile(next);
          session.presence.setProfile(next);
        }}
      />
    </label>
  );
}

/** The side that invites: send a link, then paste the reply. */
function Invite({ session }: { session: BoardSession }) {
  const [step, setStep] = useState<'start' | 'preparing' | 'sent' | 'connecting' | 'open'>(() =>
    session.invitation ? 'sent' : 'start',
  );
  const [problem, setProblem] = useState('');
  const { direct } = useStatus(session);
  const before = useRef(direct);
  // One more connection than when the reply was pasted, so it must be this one.
  if (step === 'connecting' && direct > before.current) setStep('open');

  const invite = async () => {
    setStep('preparing');
    setProblem('');
    try {
      await session.invite();
      setStep('sent');
    } catch (error) {
      setProblem(messageOf(error));
      setStep('start');
    }
  };
  const accept = async (pasted: string) => {
    setProblem('');
    if (!pasted.trim()) return;
    try {
      before.current = session.status.direct;
      await session.invitation?.link.accept(pasted);
      setStep('connecting');
    } catch (error) {
      setProblem(messageOf(error));
    }
  };

  if (step === 'start' || step === 'preparing') {
    return (
      <>
        <p>
          Work on this board together, straight from your browser to theirs. No server sees it. Both
          browsers ask a public Google server for their own address, to find a way to each other.
        </p>
        <Problem text={problem} />
        <button
          type="button"
          className="primary"
          disabled={step === 'preparing'}
          onClick={() => void invite()}
        >
          {step === 'preparing' ? 'Preparing' : 'Invite somebody'}
        </button>
      </>
    );
  }
  if (step === 'open') {
    return (
      <>
        <p role="status">
          <strong>You are connected.</strong> Changes go straight between you for as long as you
          both keep the board open. After that, each of you has a copy.
        </p>
        <button type="button" className="secondary" onClick={() => void invite()}>
          Invite somebody else
        </button>
      </>
    );
  }
  return (
    <>
      <ol className="steps">
        <li>
          Send them this link. It works once, for one person.
          <CopyRow
            label="Invitation"
            value={linkTo(`meet/${session.id}/${session.invitation?.code}`)}
            action="Copy link"
          />
          <QrPicture text={linkTo(`meet/${session.id}/${session.invitation?.code}`)} />
        </li>
        <li>
          <label className="field">
            They get a reply to send you. Paste it here, and keep this page open until then.
            <input
              placeholder="Their reply"
              autoComplete="off"
              spellCheck={false}
              readOnly={step === 'connecting'}
              onChange={(event) => void accept(event.target.value)}
            />
          </label>
          <Problem text={problem} />
          {step === 'connecting' && <Connecting />}
        </li>
      </ol>
      <button type="button" className="secondary" onClick={() => void invite()}>
        Start over with a new link
      </button>
    </>
  );
}

/** The side that was invited: send the reply, and wait. */
export function JoinDialog({
  session,
  invitation,
  onClose,
}: {
  session: BoardSession;
  invitation: string;
  onClose: () => void;
}) {
  const [reply, setReply] = useState('');
  const [problem, setProblem] = useState('');
  const { direct } = useStatus(session);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!canConnectDirectly) {
      setProblem('This browser cannot connect to others directly.');
      return;
    }
    if (!isInvitation(invitation)) {
      setProblem(
        'Part of this link is missing. Ask for it again, or use this empty board for yourself.',
      );
      return;
    }
    let isOpen = true;
    let link: DirectLink | null = null;
    session.reply(invitation).then(
      (started) => {
        link = started.link;
        if (isOpen) setReply(started.code);
        else link.close();
      },
      (error: unknown) => isOpen && setProblem(messageOf(error)),
    );
    return () => {
      isOpen = false;
      if (link?.state === 'waiting') link.close();
    };
  }, [session, invitation]);

  useEffect(() => {
    if (direct === 0) return;
    // The invitation is used up, and a reload should open the board and not try it again.
    history.replaceState(null, '', `#/b/${session.id}`);
    close.current();
  }, [session, direct]);

  return (
    <Dialog title="You are invited to a board" onClose={onClose}>
      <p>
        Driftless is a whiteboard for drawing together. There is nothing to install and no account
        to make.
      </p>
      {!problem && <NameField session={session} />}
      <Problem text={problem} />
      {!problem && !reply && <p>Preparing your reply.</p>}
      {reply && (
        <>
          <p>
            One more step. Send this reply back to whoever invited you, and keep this page open. The
            board appears as soon as they have pasted it.
          </p>
          <CopyRow label="Your reply" value={reply} action="Copy reply" />
          <Connecting text="Waiting for them" />
        </>
      )}
    </Dialog>
  );
}

const PATIENCE = 20_000;

function Connecting({ text = 'Connecting' }: { text?: string }) {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), PATIENCE);
    return () => clearTimeout(timer);
  }, []);
  const isWaitingForPerson = text !== 'Connecting';
  return (
    <p className="waiting" role="status">
      {isSlow && !isWaitingForPerson
        ? 'Still trying. Some networks, often at offices and on phones, do not let browsers connect to each other.'
        : text}
    </p>
  );
}

function Problem({ text }: { text: string }) {
  return text ? (
    <p className="problem" role="alert">
      {text}
    </p>
  ) : null;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
