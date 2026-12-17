'use strict';

const { SQSClient } = require('@aws-sdk/client-sqs');

/** Shared SQS client for the standard entry queue. */
const sqs = new SQSClient({});

module.exports = { sqs };
