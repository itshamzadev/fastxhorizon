module.exports = {
  testEnvironment: 'jsdom',            // for React tests
  setupFiles: ['<rootDir>/jest.setup.js'],
  setupFilesAfterEnv: ['@testing-library/jest-dom/extend-expect'],
  moduleNameMapper: {
    '\\.(css|less|png|jpg|svg)$': 'identity-obj-proxy',
    // This Jest does not read package "exports"; point react-router v7's subpath at its CommonJS build.
    '^react-router/dom$': '<rootDir>/node_modules/react-router/dist/development/dom-export.js',
  },
  transform: {
    '^.+\\.(js|jsx)$': 'babel-jest'
  },
  transformIgnorePatterns: [
    '/node_modules/(?!@mui|react-material-ui-carousel)/'
  ],
  testPathIgnorePatterns: ['/node_modules/', '/build/'],
};
