# Official Apify Node.js base image. Plain HTTP only, no browser layers.
FROM apify/actor-node:22

# Install production dependencies, then add the Apify SDK for the Actor entrypoint.
# Runtime package.json keeps cheerio as its only dependency so npm tarballs stay tiny.
COPY package*.json ./
RUN npm --quiet set progress=false \
    && npm install --omit=dev \
    && npm install apify@^3.8.0 --no-save \
    && echo "Installed NPM packages:" \
    && (npm list --all || true) \
    && rm -rf ~/.npm

# Copy Actor source.
COPY src ./src

# Run the Actor.
CMD ["node", "src/apify-main.js"]
