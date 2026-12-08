import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: [
      'dist/**/*',
      'node_modules/**/*',
      'server.js',
      'android/.gradle/**/*',
      'android/build/**/*',
      'android/app/build/**/*',
      'android/app/src/main/assets/public/**/*',
    ],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
