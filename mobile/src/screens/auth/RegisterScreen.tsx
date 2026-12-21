import { PicturePicker } from '@/components/pictures/Picture';
import { type PictureChoice, pictureBody } from '@/features/pictures/api';
import { GoogleSignInButton } from '@/components/google-sign-in-button';
import { AuthScreen } from '@/components/auth-screen';
import { PasswordInput } from '@/components/ui/password-input';
import { FormMessage } from '@/components/ui/feedback';
import { useTranslation } from '@/i18n';
import { Link, Redirect, router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { ApiError } from '@/lib/api';
import { register } from '@/features/auth/register';
import {
  validateRegisterForm,
  normalizeEmail,
  normalizeUsername,
  type RegisterErrors,
  type RegisterForm,
} from '@/features/auth/validation';

import { AuthHeader } from '@/components/auth-header';

const INITIAL_FORM: RegisterForm = {
  username: '',
  email: '',
  password: '',
  confirmPassword: '',
};

export default function RegisterScreen() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [picture, setPicture] = useState<PictureChoice>();
  const [form, setForm] = useState<RegisterForm>(INITIAL_FORM);
  const [errors, setErrors] = useState<RegisterErrors>({});
  const [serverError, setServerError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  function updateField(field: keyof RegisterForm, value: string) {
    setForm((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: undefined }));
    setServerError('');
  }

  async function handleSubmit() {
    if (isSubmitting) return;

    const validationErrors = validateRegisterForm(form);
    setErrors(validationErrors);
    setServerError('');

    if (Object.keys(validationErrors).length > 0) return;

    setIsSubmitting(true);

    try {
      const email = normalizeEmail(form.email);
      await register({
        ...(picture ? { picture: pictureBody(picture) } : {}),
        username: normalizeUsername(form.username),
        password: form.password,
        email,
        language:
          i18n.language === 'fr' || i18n.language === 'es'
            ? i18n.language
            : 'en',
      });

      router.replace({
        pathname: '/verification-pending',
        params: { email, cooldown: '1' },
      });
      setForm(INITIAL_FORM);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'email_taken') {
        setErrors({ email: 'errors.emailConflict' });
      } else if (error instanceof ApiError && error.status === 409) {
        setErrors({ username: 'errors.conflict' });
      } else if (error instanceof ApiError) {
        setServerError(
          error.status === 400 ? 'errors.invalid' : 'register.failed',
        );
      } else {
        setServerError('register.failed');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  if (user) return <Redirect href="/" />;

  return (
    <AuthScreen>
      <AuthHeader
        title={t('register.title')}
        description={t('register.description')}
      />
      <View className="gap-5">
        <View className="gap-2">
          <Text className="text-sm font-medium" nativeID="register-email-label">
            {t('common.email')}
          </Text>
          <Input
            accessibilityLabel={t('common.email')}
            accessibilityLabelledBy="register-email-label"
            accessibilityHint={t('register.emailHint')}
            invalid={Boolean(errors.email)}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            value={form.email}
            onChangeText={(value) => updateField('email', value)}
            editable={!isSubmitting}
          />
          <Text variant="muted">{t('register.emailHint')}</Text>
          {errors.email ? <FormMessage>{t(errors.email)}</FormMessage> : null}
        </View>

        <View className="gap-2">
          <Text
            className="text-sm font-medium"
            nativeID="register-username-label"
          >
            {t('common.username')}
          </Text>
          <Input
            accessibilityLabel={t('common.username')}
            accessibilityLabelledBy="register-username-label"
            invalid={Boolean(errors.username)}
            accessibilityHint={t('common.usernameHint')}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username-new"
            value={form.username}
            onChangeText={(value) => updateField('username', value)}
            editable={!isSubmitting}
          />
          {errors.username && <FormMessage>{t(errors.username)}</FormMessage>}
        </View>

        <View className="gap-2">
          <Text
            className="text-sm font-medium"
            nativeID="register-password-label"
          >
            {t('common.password')}
          </Text>
          <PasswordInput
            accessibilityLabel={t('common.password')}
            accessibilityLabelledBy="register-password-label"
            invalid={Boolean(errors.password)}
            autoCapitalize="none"
            autoComplete="new-password"
            value={form.password}
            onChangeText={(value) => updateField('password', value)}
            editable={!isSubmitting}
          />
          {errors.password && <FormMessage>{t(errors.password)}</FormMessage>}
        </View>

        <View className="gap-2">
          <Text
            className="text-sm font-medium"
            nativeID="register-confirm-label"
          >
            {t('common.confirmPassword')}
          </Text>
          <PasswordInput
            accessibilityLabel={t('common.confirmPassword')}
            accessibilityLabelledBy="register-confirm-label"
            invalid={Boolean(errors.confirmPassword)}
            autoCapitalize="none"
            autoComplete="new-password"
            value={form.confirmPassword}
            onChangeText={(value) => updateField('confirmPassword', value)}
            editable={!isSubmitting}
          />
          {errors.confirmPassword && (
            <FormMessage>{t(errors.confirmPassword)}</FormMessage>
          )}
        </View>

        {serverError ? <FormMessage>{t(serverError)}</FormMessage> : null}

        <PicturePicker
          kind="users"
          disabled={isSubmitting}
          value={picture}
          onChange={setPicture}
        />
        <Button
          onPress={handleSubmit}
          disabled={isSubmitting}
          accessibilityLabel={t('register.submit')}
        >
          {isSubmitting ? (
            <ActivityIndicator accessibilityLabel={t('common.loading')} />
          ) : (
            <Text>{t('register.submit')}</Text>
          )}
        </Button>

        <GoogleSignInButton disabled={isSubmitting} />
      </View>

      <View className="flex-row flex-wrap items-center justify-center gap-1">
        <Text className="text-sm text-muted-foreground">
          {t('register.hasAccount')}
        </Text>
        <Link href="/login" asChild>
          <Pressable
            accessibilityRole="link"
            className="min-h-12 min-w-12 justify-center"
          >
            <Text className="font-semibold text-primary">
              {t('login.submit')}
            </Text>
          </Pressable>
        </Link>
      </View>
    </AuthScreen>
  );
}
