import { useCallback, useState } from 'react';
import {
  Keyboard,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PicturePicker, usePicture } from '@/components/pictures/Picture';
import { savePicture, type PictureChoice } from '@/features/pictures/api';
import { GameFilterSelect } from '@/components/teams/game-filter-select';
import {
  EditorCard,
  EditorPreview,
  EditorRow,
  ScheduleField,
} from '@/components/tournaments/EditorControls';
import { Icon } from '@/components/ui/icon';
import {
  ArrowRight01Icon,
  Calendar03Icon,
  File01Icon,
  Globe02Icon,
  Settings02Icon,
  Ticket01Icon,
  Tick02Icon,
  TrophyIcon,
  UserIcon,
  UserGroupIcon,
} from '@hugeicons/core-free-icons';
import { Button } from '@/components/ui/button';
import { FormMessage, ScreenState } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import {
  createTournament,
  getTournament,
  listTournamentRoles,
  updateTournament,
} from '@/features/tournaments/api';
import { tournamentErrorKey } from '@/features/tournaments/errors';
import type {
  RegistrationFieldType,
  RegistrationPolicy,
  TeamScoringMode,
  Tournament,
  TournamentInput,
  TournamentRoles,
  TournamentMode,
  TournamentVisibility,
} from '@/features/tournaments/types';
import {
  buildTournamentInput,
  changedTournamentFields,
  validateTournament,
} from '@/features/tournaments/validation';
import { getGame } from '@/features/games/api';
import { useGameResource } from '@/features/games/use-game-resource';
import type { Game } from '@/features/games/types';
import { useTranslation } from '@/i18n';

const EMPTY: TournamentInput = {
  game_id: '',
  name: '',
  description: null,
  start_date: '',
  end_date: '',
  registration_open_at: null,
  registration_close_at: null,
  participant_type: 'solo',
  mode: 'online',
  location: null,
  visibility: 'public',
  rules: null,
  team_min_starters: null,
  team_max_starters: null,
  team_max_substitutes: null,
  registration_policy: 'open',
  waiting_list_enabled: false,
  registration_fields: [],
  check_in_open_at: null,
  check_in_close_at: null,
  max_participants: 2,
  team_scoring_mode: 'none',
  team_scoring_n: null,
};

function Editor({
  tournament,
  roles,
}: {
  tournament?: Tournament;
  roles?: TournamentRoles;
}) {
  const { t, i18n } = useTranslation();
  const { token, user } = useAuth();
  const insets = useSafeAreaInsets();
  const [picture, setPicture] = useState<PictureChoice>();
  const [persisted, setPersisted] = useState(tournament);
  const [values, setValues] = useState<TournamentInput>(tournament ?? EMPTY);
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    advanced: !!(
      tournament?.registration_open_at ||
      tournament?.check_in_open_at ||
      tournament?.check_in_close_at
    ),
  });
  const original = usePicture(persisted?.picture_url);
  const uri = picture === undefined ? original : picture?.data_url;
  function toggle(key: string) {
    return {
      expanded: !!expanded[key],
      onPress: () => setExpanded((prev) => ({ ...prev, [key]: !prev[key] })),
    };
  }
  function go(next: number) {
    Keyboard.dismiss();
    setError('');
    setPage(next);
  }
  function showError(message: string) {
    const field = message.split('.').pop()!;
    const destination: Record<string, [number, string?]> = {
      game: [0],
      name: [0],
      nameTaken: [0],
      description: [0, 'info'],
      location: [0, 'settings'],
      rules: [0, 'info'],
      dates: [1, 'advanced'],
      checkIn: [1, 'advanced'],
      teamSize: [2],
      capacity: [2, 'capacity'],
      topN: [2, 'scores'],
      registrationFields: [2, 'form'],
    };
    const target = destination[field];
    if (target) {
      const [next, section] = target;
      go(next);
      if (section) setExpanded((prev) => ({ ...prev, [section]: true }));
    }
    setError(message);
  }
  function advance() {
    const validation = validateTournament(buildTournamentInput(values));
    const fields =
      page === 0
        ? ['game', 'name', 'description', 'location', 'rules']
        : ['dates', 'checkIn'];
    if (validation && fields.includes(validation.split('.').pop()!)) {
      showError(validation);
      return;
    }
    go(page + 1);
  }
  const tabs = [
    t('tournaments.editor.tournament'),
    t('tournaments.editor.schedule'),
    t('tournaments.participants'),
  ];
  const dateLabel = (date: string) =>
    new Date(date).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  const locked =
    tournament?.status === 'ongoing' || tournament?.status === 'finished';
  const canCreate = user?.role === 'admin' || user?.role === 'user';
  const canEdit =
    user?.role === 'admin' ||
    (!tournament
      ? false
      : roles?.owner_id === user?.id ||
        roles?.roles.some(
          (assignment) =>
            assignment.user_id === user?.id && assignment.role === 'admin',
        ));

  const loadGame = useCallback(
    async (accessToken: string) => {
      if (!tournament) return null;
      return getGame(accessToken, tournament.game_id);
    },
    [tournament],
  );
  const gameResource = useGameResource(loadGame);
  const selectedGame = game ?? gameResource.data;

  function change<K extends keyof TournamentInput>(
    field: K,
    value: TournamentInput[K],
  ) {
    setError('');
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function save() {
    if (
      !token ||
      (!tournament && !canCreate) ||
      (tournament && !canEdit) ||
      busy
    )
      return;
    const input = buildTournamentInput(values);
    const validation = validateTournament(input);
    if (validation) {
      showError(validation);
      return;
    }
    setBusy(true);
    setError('');
    try {
      let saved = persisted;
      if (!saved) {
        saved = await createTournament(token, input);
      } else {
        const changes = changedTournamentFields(saved, input);
        if (Object.keys(changes).length) {
          saved = await updateTournament(token, saved.id, changes);
        } else if (picture === undefined) {
          setError('tournaments.noChanges');
          return;
        }
      }
      if (picture !== undefined) {
        // Keep the new ID if the separate upload fails so retrying cannot duplicate a draft.
        setPersisted(saved);
        try {
          await savePicture(token, 'tournaments', saved.id, picture);
        } catch {
          setError('pictures.saveFailed');
          return;
        }
      }
      router.replace({
        pathname: '/(authenticated)/tournaments/[tournamentId]',
        params: { tournamentId: saved.id },
      });
    } catch (caught) {
      showError(tournamentErrorKey(caught));
    } finally {
      setBusy(false);
    }
  }

  if ((!tournament && !canCreate) || (tournament && !canEdit))
    return <ScreenState error message={t('errors.forbidden')} />;

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-background"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={100}
    >
      <View className="flex-row gap-1 px-4 py-2">
        {tabs.map((tab, index) => (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityState={{ selected: page === index }}
            disabled={busy}
            onPress={() => go(index)}
            className={
              'min-h-11 flex-1 items-center justify-center rounded-full ' +
              (page === index ? 'bg-primary' : '')
            }
          >
            <Text
              className={
                'text-center text-sm font-semibold ' +
                (page === index
                  ? 'text-primary-foreground'
                  : 'text-muted-foreground')
              }
            >
              {tab}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScrollView
        key={page}
        className="flex-1"
        contentContainerClassName="gap-3 px-4 pb-4 pt-1"
        keyboardShouldPersistTaps="handled"
      >
        {page !== 1 ? (
          <EditorPreview
            name={values.name}
            game={selectedGame?.name}
            status={persisted?.status ?? 'draft'}
            uri={uri}
            onRemove={
              page === 0 &&
              !busy &&
              (uri || (picture === undefined && persisted?.picture_url))
                ? () => setPicture(persisted?.picture_url ? null : undefined)
                : undefined
            }
          />
        ) : null}
        {page === 0 ? (
          <>
            <EditorCard>
              {persisted ? (
                <Text variant="muted">
                  {t('tournaments.fields.game')}:{' '}
                  {selectedGame?.name ?? persisted.game_id}
                </Text>
              ) : (
                <GameFilterSelect
                  inline
                  selectedGame={selectedGame}
                  includeAllGames={false}
                  label={t('tournaments.fields.game')}
                  onSelect={(choice) => {
                    setGame(choice);
                    change('game_id', choice?.id ?? '');
                  }}
                />
              )}
              <Field
                label={t('tournaments.fields.name')}
                value={values.name}
                onChangeText={(value) => change('name', value)}
              />
              <PicturePicker
                embedded
                existing={null}
                disabled={busy}
                kind="tournaments"
                id={persisted?.id}
                value={picture}
                onChange={setPicture}
              />
            </EditorCard>
            <EditorCard>
              <EditorRow
                icon={Globe02Icon}
                label={t('tournaments.editor.settings')}
                summary={
                  t('tournaments.mode.' + values.mode) +
                  ' · ' +
                  t('tournaments.visibility.' + values.visibility)
                }
                {...toggle('settings')}
              >
                <Choice
                  label={t('tournaments.fields.mode')}
                  values={['online', 'in_person', 'hybrid'] as const}
                  selected={values.mode}
                  labelFor={(value) => t(`tournaments.mode.${value}`)}
                  onSelect={(value: TournamentMode) => change('mode', value)}
                />
                {values.mode !== 'online' ? (
                  <Field
                    label={t('tournaments.fields.location')}
                    value={values.location ?? ''}
                    onChangeText={(value) => change('location', value || null)}
                  />
                ) : null}
                <Choice
                  label={t('tournaments.fields.visibility')}
                  values={['public', 'invitation_only'] as const}
                  selected={values.visibility}
                  labelFor={(value) => t(`tournaments.visibility.${value}`)}
                  onSelect={(value: TournamentVisibility) =>
                    change('visibility', value)
                  }
                />
              </EditorRow>
              <View className="h-px bg-border" />
              <EditorRow
                icon={File01Icon}
                label={t('tournaments.editor.info')}
                {...toggle('info')}
              >
                <Field
                  label={t('tournaments.fields.description')}
                  value={values.description ?? ''}
                  onChangeText={(value) => change('description', value)}
                  multiline
                />
                <Field
                  label={t('tournaments.fields.rules')}
                  value={values.rules ?? ''}
                  onChangeText={(value) => change('rules', value || null)}
                  multiline
                />
              </EditorRow>
            </EditorCard>
          </>
        ) : null}
        {page === 1 ? (
          <>
            <EditorCard
              icon={Calendar03Icon}
              label={t('tournaments.editor.eventDates')}
            >
              <ScheduleField
                label={t('tournaments.fields.startDate')}
                value={values.start_date}
                onChange={(value) => change('start_date', value ?? '')}
              />
              <ScheduleField
                clock
                label={t('tournaments.fields.endDate')}
                value={values.end_date}
                onChange={(value) => change('end_date', value ?? '')}
              />
            </EditorCard>
            <EditorCard
              icon={Ticket01Icon}
              label={t('tournaments.status.registration')}
            >
              <ScheduleField
                clock
                label={t('tournaments.fields.registrationClose')}
                value={values.registration_close_at}
                onChange={(value) => change('registration_close_at', value)}
                optional
              />
              <EditorRow
                icon={Settings02Icon}
                label={t('tournaments.editor.advanced')}
                {...toggle('advanced')}
              >
                <ScheduleField
                  label={t('tournaments.fields.registrationOpen')}
                  value={values.registration_open_at}
                  onChange={(value) => change('registration_open_at', value)}
                  optional
                />
                <ScheduleField
                  disabled={locked || !!tournament?.check_in_settled_at}
                  label={t('tournaments.fields.checkInOpen')}
                  value={values.check_in_open_at}
                  onChange={(value) => change('check_in_open_at', value)}
                  optional
                />
                <ScheduleField
                  clock
                  disabled={locked || !!tournament?.check_in_settled_at}
                  label={t('tournaments.fields.checkInClose')}
                  value={values.check_in_close_at}
                  onChange={(value) => change('check_in_close_at', value)}
                  optional
                />
              </EditorRow>
            </EditorCard>
            <Text variant="muted">{t('tournaments.editor.datesHelp')}</Text>
          </>
        ) : null}
        {page === 2 ? (
          <>
            <EditorCard
              icon={UserGroupIcon}
              label={t('tournaments.participants')}
            >
              {persisted ? (
                <Text>
                  {t('tournaments.participantType.' + values.participant_type)}
                </Text>
              ) : (
                <View className="flex-row gap-2">
                  {(['solo', 'team'] as const).map((type) => {
                    const selected = type === values.participant_type;
                    return (
                      <Button
                        key={type}
                        variant={selected ? 'secondary' : 'outline'}
                        accessibilityState={{ selected }}
                        className="flex-1"
                        onPress={() => change('participant_type', type)}
                      >
                        <Icon
                          icon={type === 'team' ? UserGroupIcon : UserIcon}
                          tone={selected ? 'primary' : 'foreground'}
                        />
                        <Text>{t('tournaments.participantType.' + type)}</Text>
                      </Button>
                    );
                  })}
                </View>
              )}
              {values.participant_type === 'team' ? (
                <View className="gap-3">
                  <Field
                    label={t('tournaments.fields.teamMinStarters')}
                    value={String(values.team_min_starters ?? '')}
                    onChangeText={(value) =>
                      change('team_min_starters', value ? Number(value) : null)
                    }
                    keyboardType="number-pad"
                    editable={!locked}
                  />
                  <Field
                    label={t('tournaments.fields.teamMaxStarters')}
                    value={String(values.team_max_starters ?? '')}
                    onChangeText={(value) =>
                      change('team_max_starters', value ? Number(value) : null)
                    }
                    keyboardType="number-pad"
                    editable={!locked}
                  />
                  <Field
                    label={t('tournaments.fields.teamMaxSubstitutes')}
                    value={String(values.team_max_substitutes ?? '')}
                    onChangeText={(value) =>
                      change(
                        'team_max_substitutes',
                        value ? Number(value) : null,
                      )
                    }
                    keyboardType="number-pad"
                    editable={!locked}
                  />
                </View>
              ) : null}

              <EditorRow
                icon={UserGroupIcon}
                label={t('tournaments.editor.capacity')}
                summary={String(values.max_participants)}
                {...toggle('capacity')}
              >
                <Field
                  label={t('tournaments.fields.maxParticipants')}
                  hint={t(
                    values.participant_type === 'team'
                      ? 'tournaments.editor.teamCapacityHelp'
                      : 'tournaments.editor.soloCapacityHelp',
                  )}
                  value={String(values.max_participants)}
                  onChangeText={(value) =>
                    change('max_participants', Number(value))
                  }
                  keyboardType="number-pad"
                  editable={!locked}
                />
              </EditorRow>
            </EditorCard>
            <EditorCard>
              <EditorRow
                icon={Ticket01Icon}
                label={t('tournaments.status.registration')}
                summary={t(
                  'tournaments.registrationPolicy.' +
                    values.registration_policy,
                )}
                {...toggle('policy')}
              >
                <Choice
                  label={t('tournaments.fields.registrationPolicy')}
                  values={['open', 'approval_required'] as const}
                  selected={values.registration_policy}
                  labelFor={(value) =>
                    t(`tournaments.registrationPolicy.${value}`)
                  }
                  onSelect={(value: RegistrationPolicy) =>
                    change('registration_policy', value)
                  }
                />
                <Choice
                  label={t('tournaments.fields.waitingList')}
                  values={['enabled', 'disabled'] as const}
                  selected={
                    values.waiting_list_enabled ? 'enabled' : 'disabled'
                  }
                  labelFor={(value) => t(`common.${value}`)}
                  onSelect={(value) =>
                    change('waiting_list_enabled', value === 'enabled')
                  }
                />
              </EditorRow>
              <View className="h-px bg-border" />
              <EditorRow
                icon={File01Icon}
                label={t('tournaments.editor.custom')}
                summary={
                  values.registration_fields.length
                    ? String(values.registration_fields.length)
                    : undefined
                }
                {...toggle('form')}
              >
                <RegistrationFieldsEditor
                  fields={values.registration_fields}
                  onChange={(fields) => change('registration_fields', fields)}
                />
              </EditorRow>
              {values.participant_type === 'solo' ? (
                <>
                  <View className="h-px bg-border" />
                  <EditorRow
                    icon={TrophyIcon}
                    label={t('tournaments.editor.scoring')}
                    {...toggle('scores')}
                  >
                    <Choice
                      label={t('tournaments.fields.teamScoringMode')}
                      values={['none', 'sum', 'best', 'top_n'] as const}
                      selected={values.team_scoring_mode}
                      labelFor={(value) =>
                        t(`tournaments.teamScoring.${value}`)
                      }
                      descriptionFor={(value) =>
                        t(`tournaments.teamScoringHelp.${value}`)
                      }
                      onSelect={(value: TeamScoringMode) =>
                        change('team_scoring_mode', value)
                      }
                      disabled={locked}
                    />
                    {values.team_scoring_mode === 'top_n' ? (
                      <Field
                        label={t('tournaments.fields.teamScoringN')}
                        hint={t('tournaments.editor.topNHelp')}
                        value={String(values.team_scoring_n ?? '')}
                        onChangeText={(value) =>
                          change('team_scoring_n', value ? Number(value) : null)
                        }
                        keyboardType="number-pad"
                        editable={!locked}
                      />
                    ) : null}
                  </EditorRow>
                </>
              ) : null}
            </EditorCard>
            <EditorCard>
              <EditorRow
                icon={Calendar03Icon}
                label={
                  values.start_date && values.end_date
                    ? dateLabel(values.start_date) +
                      ' – ' +
                      dateLabel(values.end_date)
                    : tabs[1]
                }
                summary={t('tournaments.editor.modify')}
                onPress={() => go(1)}
              />
            </EditorCard>
          </>
        ) : null}
      </ScrollView>
      <View
        className="gap-2 px-4 pt-2"
        style={{ paddingBottom: insets.bottom + 12 }}
      >
        {error ? <FormMessage>{t(error)}</FormMessage> : null}
        <Button
          disabled={busy}
          onPress={() => (page === 2 ? void save() : advance())}
        >
          <Text>
            {page === 2
              ? t(persisted ? 'common.save' : 'tournaments.editor.submit')
              : t('tournaments.editor.next')}
          </Text>
          <Icon
            icon={page === 2 ? Tick02Icon : ArrowRight01Icon}
            tone="primary-foreground"
          />
        </Button>
      </View>
    </KeyboardAvoidingView>
  );
}

function Field({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & React.ComponentProps<typeof Input>) {
  return (
    <View className="gap-1">
      <Text className="font-medium">{label}</Text>
      {hint ? <Text variant="muted">{hint}</Text> : null}
      <Input accessibilityLabel={label} {...props} />
    </View>
  );
}

function Choice<T extends string>({
  label,
  values,
  selected,
  labelFor,
  descriptionFor,
  onSelect,
  disabled,
}: {
  label: string;
  values: readonly T[];
  selected: T;
  labelFor: (value: T) => string;
  descriptionFor?: (value: T) => string;
  onSelect: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <View className="gap-2">
      <Text className="font-medium">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {values.map((value) => (
          <Button
            key={value}
            size="sm"
            variant={selected === value ? 'default' : 'outline'}
            disabled={disabled}
            onPress={() => onSelect(value)}
          >
            <Text>{labelFor(value)}</Text>
          </Button>
        ))}
      </View>
      {descriptionFor ? (
        <Text variant="muted">{descriptionFor(selected)}</Text>
      ) : null}
    </View>
  );
}

function RegistrationFieldsEditor({
  fields,
  onChange,
}: {
  fields: TournamentInput['registration_fields'];
  onChange: (fields: TournamentInput['registration_fields']) => void;
}) {
  const { t } = useTranslation();
  const update = (index: number, changes: Partial<(typeof fields)[number]>) =>
    onChange(
      fields.map((field, itemIndex) =>
        itemIndex === index ? { ...field, ...changes } : field,
      ),
    );

  return (
    <View className="gap-3">
      <SectionTitle
        title={t('tournaments.editor.registrationFields')}
        description={t('tournaments.editor.registrationFieldsHelp')}
      />
      {fields.map((field, index) => (
        <View key={index} className="gap-2 rounded-md border border-border p-3">
          <Field
            label={t('tournaments.fields.fieldKey')}
            value={field.key}
            onChangeText={(value) =>
              update(index, { key: value.replace(/[^a-zA-Z0-9_]/g, '') })
            }
            autoCapitalize="none"
          />
          <Field
            label={t('tournaments.fields.fieldLabel')}
            value={field.label}
            onChangeText={(value) => update(index, { label: value })}
          />
          <Choice
            label={t('tournaments.fields.fieldType')}
            values={['text', 'number', 'select', 'boolean'] as const}
            selected={field.field_type}
            labelFor={(value) => t(`tournaments.fieldType.${value}`)}
            onSelect={(value: RegistrationFieldType) =>
              update(index, {
                field_type: value,
                options: value === 'select' ? field.options : [],
              })
            }
          />
          {field.field_type === 'select' ? (
            <Field
              label={t('tournaments.fields.fieldOptions')}
              value={field.options.join(',')}
              onChangeText={(value) =>
                update(index, {
                  options: value.split(','),
                })
              }
            />
          ) : null}
          <Choice
            label={t('tournaments.fields.required')}
            values={['true', 'false'] as const}
            selected={String(field.required) as 'true' | 'false'}
            labelFor={(value) => t(`common.${value}`)}
            onSelect={(value) => update(index, { required: value === 'true' })}
          />
          <Button
            variant="destructive"
            onPress={() =>
              onChange(fields.filter((_, itemIndex) => itemIndex !== index))
            }
          >
            <Text>{t('common.delete')}</Text>
          </Button>
        </View>
      ))}
      <Button
        variant="outline"
        onPress={() =>
          onChange([
            ...fields,
            {
              key: `field_${fields.length + 1}`,
              label: '',
              field_type: 'text',
              required: false,
              options: [],
            },
          ])
        }
      >
        <Text>{t('tournaments.editor.addRegistrationField')}</Text>
      </Button>
    </View>
  );
}

function SectionTitle({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <View className="gap-1 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <Text className="text-lg font-semibold">{title}</Text>
      <Text variant="muted">{description}</Text>
    </View>
  );
}

export function CreateTournamentScreen() {
  return <Editor />;
}

export function EditTournamentScreen() {
  const { t } = useTranslation();
  const { tournamentId } = useLocalSearchParams<{ tournamentId: string }>();
  const load = useCallback(
    async (token: string) => {
      const tournament = await getTournament(token, tournamentId);
      const roles = await listTournamentRoles(token, tournamentId);
      return { tournament, roles };
    },
    [tournamentId],
  );
  const { data, loading, error, reload } = useGameResource(
    load,
    tournamentErrorKey,
  );
  if (loading || error || !data)
    return (
      <ScreenState
        loading={loading}
        error={Boolean(error)}
        message={t(error || 'tournaments.loading')}
        onRetry={error ? () => void reload() : undefined}
      />
    );
  return (
    <Editor
      key={data.tournament.id}
      tournament={data.tournament}
      roles={data.roles}
    />
  );
}
