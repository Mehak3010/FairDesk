'use strict';

/** Jest configuration for the backend. CommonJS, node environment. */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/test/**/*.test.js'],
  collectCoverageFrom: ['src/**/*.js', '!src/**/index.js'],
  coverageThreshold: {
    global: {
      lines: 80,
    },
  },
};
