module.exports = {
  initializeSecrets: jest.fn().mockResolvedValue(undefined),
  loadSecretsFromAWS: jest.fn().mockResolvedValue({}),
  reloadSecrets: jest.fn().mockResolvedValue(undefined),
  rotateSecret: jest.fn().mockResolvedValue({ rotated: true }),
  invalidateOldKey: jest.fn().mockResolvedValue({ invalidated: true }),
  getActiveSecretVersion: jest.fn().mockReturnValue('v2'),
  getSecretVersion: jest.fn().mockImplementation((name, version) => {
    if (version === 'v1') {
      return null;
    }
    return { name, version, value: 'test-secret-placeholder' };
  }),
  isSecretValid: jest.fn().mockImplementation((name, version) => version !== 'v1'),
};