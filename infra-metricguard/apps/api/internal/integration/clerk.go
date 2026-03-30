package integration

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

// ClerkClient interacts with the Clerk Backend API.
type ClerkClient struct {
	secretKey string
	baseURL   string
	client    *http.Client
}

// NewClerkClient creates a new ClerkClient.
func NewClerkClient(secretKey string) *ClerkClient {
	return &ClerkClient{
		secretKey: secretKey,
		baseURL:   "https://api.clerk.com/v1",
		client:    &http.Client{Timeout: 10 * time.Second},
	}
}

// patchOrgMetadata sends a PATCH to Clerk to merge fields into public_metadata.
func (c *ClerkClient) patchOrgMetadata(orgID string, fields map[string]any) error {
	metadata := map[string]any{
		"public_metadata": fields,
	}

	body, err := json.Marshal(metadata)
	if err != nil {
		return fmt.Errorf("marshal metadata: %w", err)
	}

	req, err := http.NewRequest(http.MethodPatch,
		fmt.Sprintf("%s/organizations/%s", c.baseURL, orgID), bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("create request: %w", err)
	}

	req.Header.Set("Authorization", "Bearer "+c.secretKey)
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.client.Do(req)
	if err != nil {
		return fmt.Errorf("clerk API call: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return fmt.Errorf("clerk API error: status %d", resp.StatusCode)
	}

	return nil
}

// UpdateOrgTier updates the organization's public_metadata with the tier and Stripe customer ID.
func (c *ClerkClient) UpdateOrgTier(orgID, tier, stripeCustomerID string) error {
	return c.patchOrgMetadata(orgID, map[string]any{
		"tier":               tier,
		"stripe_customer_id": stripeCustomerID,
	})
}

// UpdateOrgLicenseKey stores the license key in the organization's public_metadata
// so the frontend can read it via getOrgLicenseKey().
func (c *ClerkClient) UpdateOrgLicenseKey(orgID, licenseKey string) error {
	return c.patchOrgMetadata(orgID, map[string]any{
		"metricguard_license_key": licenseKey,
	})
}

// UpdateOrgOnUpgrade atomically sets tier, Stripe customer, and license key in a single PATCH.
func (c *ClerkClient) UpdateOrgOnUpgrade(orgID, tier, stripeCustomerID, licenseKey string) error {
	return c.patchOrgMetadata(orgID, map[string]any{
		"tier":                    tier,
		"stripe_customer_id":     stripeCustomerID,
		"metricguard_license_key": licenseKey,
	})
}
